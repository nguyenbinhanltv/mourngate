"""Ossuary Hauler: a brute bent under a net of skulls. A cracked bell is jammed over his tiny head, his left arm was stapled on from another body,
his right fist drags the iron clapper of the bell he once rang.

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/hauler.py --"
$BL high ; $BL bake ; $BL rig                 # rebuilds the asset, one short job each
$BL sculpt | $BL look [clip 0.4] | $BL poses attack1 run [yaw=-60] | $BL preview     # pictures (on the CPU); sculpt shows the high mesh
"""
import json
import math
import pathlib
import sys
import traceback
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
from mg.util import co, get_attr, normals, set_attr, set_co, smoothstep as sm, unit  # noqa: E402

ID = 'hauler'
WORK = mg.ROOT / 'artifacts/art/hauler'
OUT = mg.ROOT / 'public/assets/characters/hauler'
SIDES = (('_L', 1), ('_R', -1))
SQ = [(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)]
LC, LR = np.array([0, .34, 1.94]), np.array([.62, .47, .55])          # the load: middle and radii
HC, HK = np.array([0, -.505, 2.00]), 1.18                              # the head: middle and size
BALL, BALL_R, TIP = 1.27, .178, 1.60                                   # clapper: middle of the ball, its strike face from the axis, end of the flight (from the grip)
FACE = np.array([-.88, -.475])                                          # the strike face looks this way across the shaft: in nearly every pose that is the side on the floor


# --- skeleton --------------------------------------------------------------------------------------------------------
def bones():
    t = {}
    b = lambda n, p, a, z: R.add_bone(t, n, p, a, z)
    b('root', None, (0, 0, 0), (0, 0, .30))
    b('hips', 'root', (0, .06, 1.00), (0, .07, 1.20))
    b('spine', 'hips', (0, .07, 1.20), (0, .04, 1.48))
    b('chest', 'spine', (0, .04, 1.48), (0, -.14, 1.92))
    b('neck', 'chest', (0, -.24, 1.88), (0, -.42, 1.94))
    b('head', 'neck', (0, -.42, 1.94), (0, -.47, 2.18))
    b('jaw', 'head', HC + (0, .03, -.05), HC + (0, -.12, -.17))
    for s, m, sh, l1, l2, lh in (('_L', 1, (.47, -.06, 1.86), .56, .58, .29), ('_R', -1, (.49, -.07, 1.85), .50, .50, .28)):
        M = np.array([m, 1, 1])
        d = np.array([.7071, 0, -.7071])
        sh = np.array(sh)
        el = sh + d * l1 + (0, .02, 0)
        wr = el + d * l2 + (0, -.035, 0)
        b('clavicle' + s, 'chest', np.array([.08, -.16, 1.80]) * M, sh * M)
        b('upperarm' + s, 'clavicle' + s, sh * M, el * M)
        b('forearm' + s, 'upperarm' + s, el * M, wr * M)
        b('hand' + s, 'forearm' + s, wr * M, (wr + d * lh) * M)
        hj, kn, an, ba, to = (np.array(p) * M for p in ((.24, .05, .97), (.30, -.05, .55), (.315, .07, .13), (.36, -.15, .040), (.375, -.29, .032)))
        b('thigh' + s, 'hips', hj, kn)
        b('shin' + s, 'thigh' + s, kn, an)
        b('foot' + s, 'shin' + s, an, ba)
        b('toe' + s, 'foot' + s, ba, to)
    w, h = R.J(t, 'hand_L'), R.J(t, 'hand_L', 1)
    b('fingers_L', 'hand_L', w + (h - w) * .55, w + (h - w) * 1.15)
    b('clapper', 'hand_R', fist(t, -1), fist(t, -1) + (0, -.5, 0))
    R.add_chain(t, 'belly', 'spine', [(0, -.02, 1.16), (0, -.44, 1.06)])
    R.add_chain(t, 'load', 'chest', [(0, .10, 1.62), (0, .33, 1.98), (0, .42, 2.48)])
    R.add_chain(t, 'apron', 'hips', [(0, -.40, .93), (0, -.42, .66), (0, -.40, .38)])
    R.add_chain(t, 'rag', 'hips', [(0, .34, .98), (0, .40, .68), (0, .44, .36)])
    R.add_chain(t, 'bell', 'load_1', [BELL_AT, BELL_AT + (0, .03, -.17), BELL_AT + (0, .04, -.46)])
    R.add_chain(t, 'charm', 'hips', [CHARM_AT, CHARM_AT + (.01, -.02, -.34)])
    R.add_chain(t, 'tail', 'forearm_L', [w + (0, 0, -.06), w + (0, 0, -.27), w + (0, 0, -.50)])
    return t


BELL_AT, CHARM_AT = np.array([-.27, .80, 1.66]), np.array([.37, -.25, .97])


def fist(t, m):
    """Middle of the closed fist: m +1 left, -1 right."""
    s = '_L' if m > 0 else '_R'
    d = unit(R.J(t, 'hand' + s, 1) - R.J(t, 'hand' + s))
    return R.J(t, 'hand' + s) + d * .150 + np.array([-m * .707, 0, -.707]) * .058


# --- helpers ---------------------------------------------------------------------------------------------------------
def bvh(*obs):
    v, f = [], []
    for ob in obs:
        ob.data.calc_loop_triangles()
        n = len(v)
        v += [x.co.copy() for x in ob.data.vertices]
        f += [tuple(i + n for i in t.vertices) for t in ob.data.loop_triangles]
    return BVHTree.FromPolygons(v, f)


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


def cull(ob, dead):
    """Delete the faces whose corners are all in the boolean mask."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(dead[v.index] for v in f.verts)], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def push_out(ob, tree, gap, reach=.15):
    p = co(ob)
    for i, q in enumerate(p):
        h = tree.find_nearest(Vector(q), reach)
        if h[0] is not None and (Vector(q) - h[0]).dot(h[1]) < gap:
            p[i] = np.array(h[0] + h[1] * gap)
    set_co(ob, p)
    return ob


def cast(tree, frm, to, off):
    """First surface point on the way from outside to inside, lifted by off."""
    frm, to = np.asarray(frm, float), np.asarray(to, float)
    d = unit(to - frm)
    h = tree.ray_cast(Vector(frm), Vector(d), float(np.linalg.norm(to - frm)))
    return (np.array(h[0]) if h[0] else to) - d * off


def near(tree, p, off):
    h = tree.find_nearest(Vector(p))
    return np.array(h[0] + h[1] * off), np.array(h[1])


def one_sided(high, tris, axis, keep=.05):
    """Low mesh of a hanging cloth without the inside that nobody sees; axis(p) = the nearest points of the middle line it hangs around."""
    lo = B.make_low(high, tris, keep_loose=True)
    p, n = co(lo), normals(lo)
    side = np.einsum('ij,ij->i', unit(p - axis(p)), n)
    edge = np.nonzero(np.abs(side) < .45)[0]
    ke = KDTree(max(1, len(edge)))
    for i in edge:
        ke.insert(p[i], int(i))
    ke.balance()
    return cull(lo, (side < -.2) & np.array([(ke.find(q)[2] or 0) > keep for q in p]))


def paint(ob, mat, mask):
    """Second material on the faces whose centre gives mask(P) > .5."""
    me = ob.data
    c = np.empty(len(me.polygons) * 3, np.float32)
    me.polygons.foreach_get('center', c)
    hit = np.asarray(mask(c.reshape(-1, 3).astype(float))) > .5
    me.materials.append(mat)
    i = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', i)
    me.polygons.foreach_set('material_index', np.where(hit, len(me.materials) - 1, i).astype(np.int32))
    return ob


def line_dist(p, line):
    """Distance of points to a polyline."""
    line = np.asarray(line, float)
    best = np.full(len(p), 9.0)
    for a, b in zip(line[:-1], line[1:]):
        d = b - a
        t = np.clip(((p - a) @ d) / max(d @ d, 1e-12), 0, 1)
        best = np.minimum(best, np.linalg.norm(p - (a + t[:, None] * d), axis=1))
    return best


def polar(az, el):
    """Azimuth 0 = front, + = his left; degrees."""
    a, e = math.radians(az), math.radians(el)
    return np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])


def looking(f, roll=0.0):
    """Rotation that turns a thing that looks to -Y with Z up so that it looks along f."""
    f = unit(np.asarray(f, float))
    up = np.array([0, 0, 1.0]) if f[2] < .75 else np.array([0, .9, .3])
    z = unit(up - f * (up @ f))
    x = np.cross(-f, z)
    a = math.radians(roll)
    z = z * math.cos(a) + x * math.sin(a)
    return np.stack([np.cross(-f, z), -f, z], 1)


def put_at(ob, Q, k, loc):
    set_co(ob, co(ob) * k @ np.asarray(Q).T + loc)
    return ob


def chain_pair(name, pts, mat, link=.125, wire=.020, seed=0, ring=6):
    """Forged chain and its low mesh: the same links with fewer sides."""
    hi = S.chain(name, pts, link, wire, seg=7, ring=16, jitter=10, seed=seed, mat=mat)
    lo = S.chain(name + '_lo', pts, link, wire * 1.15, seg=3, ring=ring, jitter=10, seed=seed)
    return hi, tri(lo)


def strand(name, pts, radii, mat, seg=4, sub=5, rope=0.0):
    """Tube and its low mesh with `seg` sides; rope > 0 lays a rope of that radius instead."""
    hi = S.rope(name, pts, rope, 3, pitch=5.0, seg=8, mat=mat) if rope else S.tube(name, pts, radii, seg=12, sub=28, mat=mat)
    rr = np.full(len(pts), rope) if rope else np.asarray(radii)
    lo = S.tube(name + '_lo', pts, rr * 1.04, sub=sub, section=[(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * np.pi, seg, endpoint=False)])
    return hi, tri(lo)


def joined(pairs, name):
    """[(high, low)] -> one part."""
    return mg.util.join([a for a, _ in pairs], name), mg.util.join([b for _, b in pairs], name + '_low')


# --- materials -------------------------------------------------------------------------------------------------------
def pale(m, dark='#7b715c', light='#a0957a', stain='#3b2f24'):
    """Slack, unwashed skin where ha_pale says so: one value step above the rest of his own."""
    g, b = MT.G(m.node_tree), B._principled(m)
    P = g.attr('mg_pos', 1)
    n, d = g.noise(P, 5, 4, .6), g.noise(g.scale(P, (1, 1, .4)), 9, 4, .65)
    c = g.mix(g.step(n, .36, .66), dark, light)
    c = g.mix(g.mul(g.step(d, .50, .70), .75), c, stain)                 # runs of dirt and old sweat
    c = g.mix(g.mul(g.attr('mg_cav'), .95), c, '#1d1611')
    c = g.mix(g.mul(g.step(g.attr('mg_edge'), .15, .7), .5), c, '#c0b494')
    old = b.inputs['Base Color'].links[0].from_socket
    g.put(b.inputs['Base Color'], g.mix(g.attr('ha_pale'), old, c))
    return m


def mats():
    # Values: bones are the light group, his own skin the dark one, the borrowed arm and the face lie between; bronze and rust are the only colours.
    skin = dict(base='#56574c', dark='#34362f', light='#7a7b6b', tint='#4a3431', tint_amount=.5, edge='#a09e85', edge_amount=.5, dirt='#100e0c', grime='#1c1a16', grime_amount=.7, grime_z=(.05, 1.05), macro=4.5, detail=1.2,
                rough=.68, rough_var=.22, pattern_dark=.32, streaks=.45, streak_scale=8)
    bone = dict(base='#b3a783', dark='#7d7158', light='#d6cba6', edge='#efe6c6', edge_amount=.6, tint='#7a5f42', tint_amount=.45, dirt='#1a120c', dirt_amount=.85, grime_amount=0, macro=6, detail=1.2, streaks=.45, streak_scale=10)
    iron = dict(base='#4b342a', dark='#26211f', light='#6e4530', tint='#7a4527', tint_amount=.4, edge='#a39a8c', edge_amount=.8, metal=.35, grime_amount=0, detail=1.2)
    return dict(
        skin=pale(MT.dead_skin('skin', **skin)),
        graft=MT.dead_skin('graft', **{**skin, 'base': '#857a61', 'dark': '#544c3e', 'light': '#a99d7e', 'tint': '#6e4239', 'tint_amount': .6, 'edge': '#c6ba9a', 'grime_amount': 0}),
        face=MT.dead_skin('face', **{**skin, 'base': '#93896f', 'dark': '#5e5747', 'light': '#b4aa8b', 'tint': '#6a423b', 'edge': '#d0c5a3', 'grime_amount': 0, 'detail': 2}),
        wound=MT.dead_skin('wound', base='#4a2420', dark='#26110f', light='#6a352c', tint='#2a1412', edge='#8a5044', edge_amount=.4, dirt='#0d0504', rough=.38, grime_amount=0, detail=1.5),
        hollow=MT.smart('hollow', None, base='#120e0b', dark='#0a0807', light='#1b1511', rough=.95, edge_amount=0, grime_amount=0, streaks=0, bump=0),
        bone=MT.bone('bone', **bone),
        old=MT.bone('old', **{**bone, 'base': '#4a3f2f', 'dark': '#2a231a', 'light': '#62563f', 'edge': '#83775b', 'tint': '#382a1e'}),
        teeth=MT.bone('teeth', **{**bone, 'base': '#a5976f', 'light': '#c2b58c', 'detail': 3}),
        sack=MT.leather('sack', base='#251d18', dark='#130f0c', light='#382c23', tint='#1d1d19', edge='#5a4a3a', edge_amount=.4, rough=.85, grime_amount=0),
        rope=MT.linen('rope', base='#3a2e23', dark='#1f1812', light='#574634', tint='#2a2018', edge='#86725a', edge_amount=.5, dirt='#0c0806', grime_amount=0, detail=2, streaks=.2),
        iron=MT.rusted_iron('iron', **{**iron, 'base': '#5e4132', 'dark': '#30261f', 'light': '#8a5638'}),
        clap=MT.rusted_iron('clap', **{**iron, 'base': '#4c443f', 'dark': '#2a2726', 'light': '#675b52', 'tint': '#5f4334', 'tint_amount': .3, 'edge': '#b3aca0', 'metal': .45, 'patina': '#583c2d', 'patina_amount': .28}),
        chain=MT.rusted_iron('chain', **{**iron, 'base': '#3f332c', 'dark': '#221d1a', 'light': '#5d4334', 'detail': 1.6}),
        strike=MT.blackened_steel('strike', base='#7d7a75', dark='#4c4a48', light='#a19d95', tint='#5a4a40', tint_amount=.16, edge='#d2ccbf', edge_amount=.80, metal=.5, rough=.42, patina='#53392b', patina_amount=.10, patina_scale=8, grime_amount=0, scratches=.8),
        bronze=MT.bronze('bronze', base='#86703f', dark='#4a3d23', light='#a9874a', edge='#e0c284', edge_amount=.85, metal=.5, patina='#3c5f54', patina_amount=.60, patina_scale=5, grime_amount=0, streaks=.7, streak_scale=9, detail=1.5),
        leather=MT.leather('leather', base='#33241a', dark='#1c130e', light='#493425', tint='#28201b', edge='#6b5038', edge_amount=.30, dirt='#0c0806', grime_amount=0, scratches=.4, detail=1.2),
        harness=MT.leather('harness', base='#473829', dark='#271c14', light='#64513d', tint='#2d251f', edge='#a08a6a', edge_amount=.70, edge_lo=.62, edge_hi=1.10, dirt='#0d0906', grime_amount=0, scratches=.6, detail=1.2),
        pad=MT.leather('pad', base='#574434', dark='#33261c', light='#7b644c', tint='#43322a', tint_amount=.4, edge='#ae9872', edge_amount=.7, edge_lo=.28, dirt='#110b08', grime_amount=0, streaks=.5, scratches=.4, bump=.5),
        yoke=MT.wood('yoke', base='#5d4a39', dark='#33271d', light='#86705a', edge='#a28c6e', edge_amount=.60, edge_lo=.45, edge_hi=.95, dirt='#120c08', detail=1.3),
        hide=MT.leather('hide', base='#4a352a', dark='#2a1d17', light='#66503f', tint='#3a1f1b', tint_amount=.5, edge='#8d745a', edge_amount=.45, dirt='#0d0907', grime='#15110d', grime_amount=.85, grime_z=(.25, .85), streaks=.6, streak_scale=8),
        rag=MT.wool('rag', base='#3a3630', dark='#211f1c', light='#524c42', tint='#2b3230', tint_amount=.4, edge='#6e6656', edge_amount=.35, dirt='#0b0908', grime='#14110e', grime_amount=.8, grime_z=(.25, .9), streaks=.5),
        wrap=MT.linen('wrap', base='#5a4f40', dark='#382f25', light='#74674f', tint='#43301f', edge='#8f8165', edge_amount=.35, dirt='#120d09', grime='#1a1410', grime_amount=.9, grime_z=(.0, .5), streaks=.6),
        wax=MT.wax('wax', base='#bcae88', dark='#83754f', light='#d6c9a3', edge='#e6dcbd', tint='#6d5836', dirt='#3a2c1b', grime_amount=0, detail=1.4),
    )


# --- body ------------------------------------------------------------------------------------------------------------
SEAM = [[(-.27, 1.56), (-.13, 1.42), (.02, 1.30)], [(.25, 1.60), (.15, 1.44), (.02, 1.30)], [(.02, 1.30), (.045, 1.14), (.02, .98), (.04, .86)]]


def trunk(t, M):
    ob = [S.ball('pelvis', (0, .07, .99), (.36, .31, .25)), S.ball('gut', (.01, -.12, 1.13), (.42, .38, .34), (10, 0, 0)), S.ball('sag', (-.03, -.20, .98), (.35, .29, .21), (6, 4, 0)),
          S.ball('ribs', (0, .01, 1.50), (.44, .35, .40), (16, 0, 0)), S.ball('hump', (0, .14, 1.78), (.50, .33, .34)),
          S.tube('nape', [(0, .06, 1.90), (0, -.16, 1.95), (0, -.38, 1.97)], [(.31, .24), (.22, .185), (.130, .125)], seg=26, sub=14)]
    for s, m in SIDES:
        k = .86 if m > 0 else 1.14                                      # his own shoulder is a boulder, the borrowed one a stump
        ob += [S.ball('delt', (.49 * m, -.06, 1.86), (.205 * k, .205 * k, .185 * k), (0, 20 * m, 0)), S.ball('lat', (.33 * m, .08, 1.46), (.17, .27, .34), (0, -8 * m, 0)),
               S.tube('trap', [(.44 * m, .02, 2.00), (.23 * m, -.05, 2.05), (.06 * m, -.22, 2.02)], [.11 * k, .115, .07], seg=14, sub=14),
               S.tube('pec', [(.44 * m, -.20, 1.80), (.29 * m, -.345, 1.66), (.12 * m, -.35, 1.63)], [(.12, .11), (.135, .11), (.08, .075)], seg=16, sub=14),
               S.ball('hip', (.25 * m, .06, .92), (.19, .20, .18))]
        for z, r, y in ((1.36, .065, .02), (1.20, .075, .0), (1.03, .070, -.03)):                # rolls at the flank
            ob.append(S.tube('roll', [(.14 * m, .34 + y, z + .05), (.36 * m, .20 + y, z + .03), (.43 * m, -.06 + y, z), (.34 * m, -.32 + y, z - .05)], [r * .6, r, r, r * .5], seg=12, sub=22))
    o = K.fuse(ob, .0135, 'trunk', smooth_it=4)
    K.displace(o, .030, 2.4, 2, 5, vector=True)
    K.displace(o, .012, 6.5, 3, 6)
    K.displace(o, .012, 11, 3, 7, 'ridged', stretch=(1.0, 1.0, .5), mask=lambda P, N: sm(-.3, .5, noise.fbm(P, 3, 2, 8)))
    K.displace(o, .012, 8, 2, 9, 'pits', mask=lambda P, N: sm(.0, .5, noise.fbm(P, 2.4, 2, 19)))
    p, n = co(o), normals(o)
    front = sm(.0, -.35, n[:, 1]) * sm(-.02, -.15, p[:, 1])
    q = p[:, [0, 2]] + .010 * np.stack([noise.fbm(p, 14, 2, 21), noise.fbm(p, 14, 2, 22)], 1)
    d = np.min([line_dist(q, l) for l in SEAM], 0)
    set_co(o, p + n * (front * (.020 * np.exp(-((d - .038) / .020) ** 2) - .030 * np.exp(-(d / .013) ** 2)))[:, None])
    mg.set_mat(o, M['skin'])
    p = co(o)
    n = noise.fbm(p, 4.5, 3, 24)
    belly = sm(1.47, 1.22, p[:, 2] + .16 * n) * sm(.16, -.08, p[:, 1] + .10 * n)
    set_attr(o, 'ha_pale', np.maximum(belly * .95, .24 * sm(1.0, 1.3, p[:, 2])))
    lo = B.make_low(o, 1400)
    q = lambda c: np.min([line_dist(c[:, [0, 2]], l) for l in SEAM], 0)
    paint(o, M['wound'], lambda c: (q(c) < .020) & (c[:, 1] < -.15))
    tree = bvh(o)
    extra = []
    for i, l in enumerate(SEAM):                                        # iron staples hold the seam
        c = S.spline(np.array(l), 5 if i < 2 else 7)
        for j in range(1 if i else 0, len(c) - 1):
            a = unit(c[j + 1] - c[j])
            side = np.array([-a[1], a[0]]) * (.052 + .012 * math.sin(j * 3.1 + i))
            e = [cast(tree, (c[j][0] + side[0] * k, -1, c[j][1] + side[1] * k), (c[j][0] * .7, 0, c[j][1]), h) for k, h in ((-1, -.012), (-.92, .014), (0, .020), (.92, .014), (1, -.012))]
            extra.append(S.tube('staple', e, .0090, seg=8, sub=20, mat=M['chain']))
    return o, lo, extra, tree


def graft_staples(t, M, armL, body):
    """The borrowed arm is stapled to the shoulder."""
    sh, el = R.J(t, 'upperarm_L'), R.J(t, 'forearm_L')
    d = unit(el - sh)
    e1, e2 = np.array([0, -1.0, 0]), np.cross(d, [0, -1.0, 0])
    tree, out = bvh(armL, body), []
    for i, a in enumerate(np.radians([-60, -18, 25, 68, 115, 160])):
        r = e1 * math.cos(a) + e2 * math.sin(a)
        c = sh + d * (.085 + .012 * math.sin(i * 2.3))
        e = [cast(tree, c + r * .5 + d * k, c + d * k, h) for k, h in ((-.075, -.01), (-.068, .018), (0, .026), (.068, .018), (.075, -.01))]
        out.append(S.tube('gs', e, .0115, seg=8, sub=20, mat=M['chain']))
    return out


def arm(t, s, m, M):
    J = lambda b, f=0.0: R.J(t, b + s, f)
    sh, el, wr = J('upperarm'), J('forearm'), J('hand')
    d1, d2 = unit(el - sh), unit(wr - el)
    F, L1, L2 = np.array([0, -1.0, 0]), np.linalg.norm(el - sh), np.linalg.norm(wr - el)
    if m < 0:                                                           # his own: a tree trunk
        ob = [S.tube('up', [sh - d1 * .04, sh + d1 * .16, sh + d1 * L1 * .66, el], [.200, .180, .150, .128], seg=22, sub=24),
              S.tube('bic', [sh + d1 * .10 + F * .07, sh + d1 * .27 + F * .11, el - d1 * .06 + F * .05], [.075, .110, .05], seg=14, sub=14),
              S.tube('tri', [sh + d1 * .08 - F * .07, sh + d1 * .26 - F * .09, el - F * .07], [.08, .105, .06], seg=14, sub=14),
              S.tube('fo', [el - d2 * .03, el + d2 * .13, el + d2 * L2 * .55, wr - d2 * .03], [.132, .168, .145, .098], seg=22, sub=24),
              S.tube('brach', [el + F * .06 - d2 * .04, el + d2 * .14 + F * .10, wr - d2 * .12 + F * .05], [.06, .085, .045], seg=14, sub=14), S.ball('elb', el - F * .05, (.115, .11, .115)), S.ball('wr', wr, (.095, .09, .085))]
    else:                                                               # the borrowed one: long, stringy, a knot at the elbow
        ob = [S.tube('up', [sh - d1 * .02, sh + d1 * .14, sh + d1 * L1 * .6, el], [.158, .140, .112, .095], seg=20, sub=24),
              S.tube('bic', [sh + d1 * .14 + F * .05, sh + d1 * .30 + F * .075, el - d1 * .10 + F * .03], [.055, .080, .035], seg=14, sub=14),
              S.tube('tri', [sh + d1 * .10 - F * .05, sh + d1 * .30 - F * .065, el - F * .06], [.055, .072, .045], seg=14, sub=14),
              S.ball('elb', el - F * .045, (.098, .10, .098)), S.tube('fo', [el, el + d2 * .15, el + d2 * L2 * .6, wr - d2 * .02], [.095, .122, .092, .068], seg=20, sub=24),
              S.tube('ten', [el + d2 * .10 + F * .07, el + d2 * .34 + F * .062, wr + F * .035], [.045, .035, .026], seg=10, sub=14),
              S.tube('uln', [el - F * .07, el + d2 * .28 - F * .070, wr - F * .045], [.05, .036, .034], seg=10, sub=14), S.ball('wr', wr, (.076, .078, .068))]
    o = K.fuse(ob, .0115, 'arm' + s, smooth_it=3)
    K.displace(o, .022, 3.0, 2, 30 + m, vector=True)
    K.displace(o, .010, 9, 3, 33 + m, 'ridged', stretch=(1.0, 1.0, .5))
    K.displace(o, .007, 10, 2, 36 + m, 'pits', mask=lambda P, N: sm(.0, .5, noise.fbm(P, 3, 2, 46)))
    if m > 0:                                                           # veins
        K.displace(o, .008, 5, 2, 39, 'ridged', stretch=(1, 1, .4), mask=lambda P, N: sm(.3, .7, (P - sh) @ d1))
    else:                                                               # the forearm that no sleeve ever covered
        p = co(o)
        set_attr(o, 'ha_pale', np.maximum(.95 * sm(-.05, .10, (p - el) @ d2 + .10 * noise.fbm(p, 5, 3, 47)), .24))
    return mg.set_mat(o, M['skin' if m < 0 else 'graft'])


def hand(t, s, m, M):
    wr, hd = R.J(t, 'hand' + s), R.J(t, 'hand' + s, 1)
    n = np.array([-m * .707, 0, -.707])
    k = .335 if m < 0 else .35
    ob = [S.hand('hand', wr, hd - wr, n, size=k, curl=86 if m < 0 else 34, spread=2 if m < 0 else 11, side=m, thin=1.7 if m < 0 else 1.25, seed=5 + m), S.ball('carp', wr, (.090, .080, .080) if m < 0 else (.07, .07, .062))]
    o = K.fuse(ob, .0085, 'hand' + s, smooth_it=1)
    K.displace(o, .005, 16, 2, 88 + m, 'ridged')
    K.displace(o, .006, 7, 2, 89 + m, vector=True)
    if m < 0:
        set_attr(o, 'ha_pale', np.full(len(o.data.vertices), .85))
    return mg.set_mat(o, M['skin' if m < 0 else 'graft'])


def leg(t, s, m, M):
    J = lambda b, f=0.0: R.J(t, b + s, f)
    hp, kn, an, ba, to = J('thigh'), J('shin'), J('foot'), J('toe'), J('toe', 1)
    F, k = np.array([0, -1.0, 0]), 1.05 if m > 0 else .97
    X = np.array([m, 0, 0])
    ob = [S.tube('th', [hp + (0, 0, .06), hp * .6 + kn * .4 + X * .02, kn + (0, 0, .04)], np.array([.205, .190, .140]) * k, seg=22, sub=20), S.ball('knee', kn + F * .035, (.125, .115, .12)),
          S.tube('sh', [kn, kn * .62 + an * .38 - F * .035, an + (0, 0, .05)], np.array([.128, .148, .112]) * k, seg=20, sub=20), S.ball('ank', an + (0, .01, -.01), (.115, .125, .10)),
          S.ball('heel', an + (0, .045, -.075), (.095, .09, .065)), S.tube('foot', [an + (0, -.02, -.03), (an + ba) / 2 + (0, 0, .005), ba + (0, -.02, .02)], [(.10, .085), (.115, .068), (.135, .052)], seg=18, sub=14, up=(0, 0, 1))]
    for i, x in enumerate((-.095, -.030, .032, .088)):                   # four toes, the big one inside
        r = (.046, .037, .034, .030)[i]
        c = ba + X * x + F * (.075 - .02 * i)
        ob.append(S.tube('toe', [c - F * .05 + (0, 0, .02), c + (0, 0, .012), c + F * (.075 - .008 * i) + (0, 0, -.004)], [r, r * 1.05, r * .85], seg=10, sub=8))
    o = K.fuse(ob, .0115, 'leg' + s, smooth_it=2)
    K.displace(o, .020, 3.2, 2, 50 + m, vector=True)
    K.displace(o, .010, 9, 3, 53 + m, 'ridged', stretch=(1, 1, .5))
    p, n = co(o), normals(o)
    a = np.arctan2(p[:, 0] - an[0], -(p[:, 1] - an[1]))
    h = p[:, 2] + .040 * a / np.pi * m + .012 * noise.fbm(p, 6, 2, 55)    # rags wound round the shin
    w = sm(.12, .15, h) * sm(.50, .47, h)
    f = (h / .072) % 1.0
    set_co(o, p + n * (w * (.012 + .016 * f ** .7 - .020 * sm(.90, 1.0, f)))[:, None])
    p = p.copy()
    p[:, 2] = np.minimum(p[:, 2], 9)
    q = co(o)
    q[:, 2] = np.maximum(q[:, 2], .004)                                  # soles lie flat
    set_co(o, q)
    mg.set_mat(o, M['skin'])
    kd = KDTree(len(q))
    for i, v in enumerate(q):
        kd.insert(v, i)
    kd.balance()
    return paint(o, M['wrap'], lambda c: np.array([w[kd.find(v)[1]] for v in c]))


# --- head ------------------------------------------------------------------------------------------------------------
def head(M):
    """A slack grey face under the bell. Returns head, jaw and cap."""
    at = lambda o, extra=(0, 0, 0): S.place(o, HC, (extra[0], extra[1], extra[2]), HK)
    ob = [S.ball('c', (0, .012, .040), (.092, .108, .095)), S.ball('f', (0, -.045, -.022), (.070, .055, .078)), S.ball('occ', (0, .06, -.03), (.08, .07, .08)),
          S.tube('brow', [(.078, -.045, .004), (.040, -.092, .012), (0, -.098, .010), (-.040, -.092, .013), (-.078, -.045, .002)], [.012, .0165, .013, .0165, .012], seg=10, sub=24),
          S.tube('nose', [(0, -.092, .0), (0, -.112, -.026), (.003, -.113, -.044)], [.011, .015, .019], seg=10, sub=8), S.tube('lip', [(.034, -.085, -.080), (0, -.104, -.074), (-.034, -.085, -.081)], [.010, .013, .010], seg=8, sub=12)]
    for m in (-1, 1):
        ob += [S.tube('zyg', [(.030 * m, -.088, -.036), (.064 * m, -.062, -.030), (.086 * m, -.005, -.020)], [.014, .019, .015], seg=10, sub=14), S.ball('ear', (.094 * m, .02, -.03), (.014, .026, .036), (0, 0, 14 * m)),
               S.tube('chk', [(.058 * m, -.052, -.045), (.052 * m, -.048, -.095), (.046 * m, -.050, -.130)], [.016, .010, .012], seg=8, sub=10)]
    o = K.fuse(ob, .0052, 'head', smooth_it=2)
    eyes = [(.036 * m, -.103, -.012) for m in (-1, 1)]
    K.boolean(o, [S.ball('e', e, (.0195, .036, .0145), (0, 14 * np.sign(e[0]), 0)) for e in eyes])
    K.boolean(o, S.ball('mouth', (0, -.050, -.118), (.040, .058, .044)))
    K.remesh(o, .0052)
    K.displace(o, .006, 13, 3, 61, 'ridged', stretch=(1, 1, .5))
    K.displace(o, .012, 6, 2, 62, vector=True)
    teeth = [S.tube('tooth', [(x, -.088 + abs(x) * .55, -.076), (x * 1.03, -.092 + abs(x) * .55, -.076 - h)], [.0072, .0048], seg=6, sub=6) for x, h in ((-.030, .020), (-.017, .027), (.010, .030), (.026, .016))]
    mg.set_mat(o, M['face'])
    paint(o, M['hollow'], lambda c: np.minimum(np.min([np.linalg.norm((c - e) / (.0215, .042, .0165), axis=1) for e in eyes], 0), np.linalg.norm((c - (0, -.045, -.118)) / (.043, .060, .046), axis=1) + .02) < 1.0)
    tm = mg.util.join(teeth, 'teeth')
    mg.set_mat(tm, M['teeth'])
    # jaw, hanging open
    jb = [S.tube('jaw', [(.070, .0, -.075), (.060, -.045, -.150), (.026, -.090, -.192), (-.026, -.090, -.192), (-.060, -.045, -.150), (-.070, .0, -.075)], [.020, .022, .026, .026, .022, .020], seg=12, sub=34),
          S.ball('chin', (0, -.090, -.196), (.038, .028, .024)), S.ball('floor', (0, -.035, -.172), (.048, .055, .018)), S.tube('wattle', [(0, -.05, -.19), (0, .01, -.185), (0, .06, -.15)], [.03, .045, .055], seg=14, sub=10)]
    j = K.fuse(jb, .0052, 'jaw', smooth_it=2)
    K.displace(j, .006, 12, 3, 63, 'ridged')
    mg.set_mat(j, M['face'])
    paint(j, M['wound'], lambda c: (c[:, 2] > -.170) & (np.abs(c[:, 0]) < .042) & (c[:, 1] < -.0) & (c[:, 1] > -.083))
    jt = mg.util.join([S.tube('tooth', [(x, -.088 + abs(x) * .6, -.172), (x * .98, -.095 + abs(x) * .6, -.172 + h)], [.0075, .005], seg=6, sub=6) for x, h in ((-.034, .020), (-.012, .032), (.006, .018), (.030, .030))], 'jt')
    mg.set_mat(jt, M['teeth'])
    # the bell
    prof = [(.006, .222), (.050, .218), (.086, .196), (.104, .150), (.112, .090), (.123, .040), (.145, .000), (.158, -.018), (.150, -.030), (.128, -.018), (.108, .040), (.098, .090), (.086, .150), (.050, .190), (.006, .196)]
    c = S.lathe('cap', prof, seg=72, wobble=.006, seed=64)
    ring = lambda z, r, w: S.tube('band', [(math.cos(a) * r, math.sin(a) * r, z) for a in np.linspace(0, 2 * np.pi, 24, endpoint=False)], w, seg=8, sub=64, closed=True)
    c = K.fuse([c, ring(.006, .144, .0085), ring(.030, .128, .005), ring(.128, .108, .006)], .0055, 'cap')
    eye = [(-.044, 0, .200), (-.040, 0, .262), (0, 0, .288), (.040, 0, .262), (.044, 0, .200)]
    eye, eye_lo = S.tube('eye', eye, .0165, seg=10, sub=24, mat=M['bronze']), S.tube('eye_lo', eye, .0185, sub=6, section=[(1, 1), (-1, 1), (-1, -1), (1, -1)])
    wedge = S.tube('w', [(-.074, -.30, -.10), (-.066, -.26, .02), (-.040, -.20, .11)], [.040, .026, .003], seg=6, sub=12)
    bite = S.ball('bite', (.150, -.075, -.03), (.045, .05, .035), (0, 20, 30))
    K.boolean(c, [wedge, bite])
    K.remesh(c, .0055)
    K.dent(c, 12, (.03, .07), .16, 65)
    K.displace(c, .010, 5, 2, 66, vector=True)
    mg.set_mat(c, M['bronze'])
    tilt = (6, -9, 7)
    for x in (c, eye, eye_lo):
        S.place(x, (.004, .0, .036), tilt)
    for x in (o, tm, c, eye, eye_lo):
        at(x, (4, 0, 0))
    c_lo = mg.util.join([B.make_low(c, 230), tri(eye_lo)], 'cap_low')
    for x in (j, jt):
        at(x, (4, 0, 0))
    lh = mg.util.join([B.make_low(o, 330), B.make_low(tm, 24, keep_loose=True)], 'head_low')
    lj = mg.util.join([B.make_low(j, 130), B.make_low(jt, 24, keep_loose=True)], 'jaw_low')
    return (mg.util.join([o, tm], 'head'), tri(lh)), (mg.util.join([j, jt], 'jaw'), tri(lj)), (mg.util.join([c, eye], 'cap'), tri(c_lo))


# --- the load --------------------------------------------------------------------------------------------------------
def skull_kind(i, M):
    """Three skulls, looking to -Y, .21 high; the sockets are black."""
    o = S.skull('sk', (0, 0, 0), .21, jaw=False, seed=70 + i)
    p = co(o)
    if i == 2:                                                            # long, narrow, low brow
        set_co(o, p * (.90, 1.10, 1.02))
    k = np.array([.90, 1.10, 1.02]) if i == 2 else np.ones(3)
    temple = [S.ball('t', (x * .080, -.020, -.002), (.018, .034, .030)) for x in (-1, 1)]
    more = [S.ball('hole', (.045, -.01, .092), (.026, .022, .030))] if i == 0 else [S.tube('split', [(-.03, -.09, .05), (-.02, -.03, .10), (-.035, .05, .095)], [.004, .008, .004], seg=6)] if i == 2 else [S.ball('dint', (-.030, .02, .112), (.030, .034, .022))]
    K.boolean(o, temple + more)
    teeth = [S.tube('th', [(x, -.076 + abs(x) * .40, -.068), (x, -.080 + abs(x) * .40, -.068 - h)], [.0062, .0045], seg=6, sub=6) for x, h in zip(np.linspace(-.026, .026, 7), (.018, .022, .020, .023, .008, .021, .017))]
    o = K.fuse([o] + [S.place(x, (0, 0, 0), (0, 0, 0), k) for x in teeth], .0043, 'skull', smooth_it=0)
    K.displace(o, .0035, 18, 3, 73 + i, 'ridged')
    K.displace(o, .008, 5, 2, 76 + i, vector=True)
    K.chip(o, 10, (.008, .018), .4, 79 + i)
    mg.set_mat(o, M['bone'])
    e = [np.array((x * .029, -.088, -.012)) * k for x in (-1, 1)]
    dark = lambda c: np.min([np.linalg.norm((c - q) / (.0225, .040, .0205), axis=1) for q in e] + [np.linalg.norm((c - np.array((0, -.10, -.042)) * k) / (.013, .034, .021), axis=1)]
                            + ([np.linalg.norm((c - (.045, -.01, .080)) / (.024, .020, .030), axis=1)] if i == 0 else []), 0) < 1
    paint(o, M['hollow'], dark)
    K.finish(o)
    return o, tri(B.make_low(o, 172))


# azimuth (0 = front, + = his left), elevation, size, roll, kind, look aside, look up. Few big ones, many small ones, some on their side: a haul, not a pattern
SKULLS = [(-38, 25, .45, 10, 0, 12, 4), (-3, 41, .29, -10, 1, -8, 8), (27, 27, .37, 74, 2, 34, 4), (56, 38, .25, -34, 0, -22, 12),
          (-74, 50, .27, -28, 2, 30, -8), (-28, 72, .37, 16, 0, 12, -26), (44, 66, .26, -46, 1, -34, -14), (97, 47, .41, 30, 0, -36, -4), (152, 80, .25, 60, 2, 0, -20),
          (-93, 10, .31, -64, 1, 30, 8), (84, 4, .43, -14, 2, -22, 2), (-74, -22, .23, 40, 0, 0, 14), (70, -30, .28, -44, 1, 8, 16),
          (-140, 35, .44, 8, 0, 8, 2), (176, 41, .27, -18, 1, 10, 2), (136, 20, .36, 78, 2, 24, 6), (-168, 4, .34, 168, 0, 0, 0), (118, -24, .37, 36, 0, -12, 4)]
# long bones in the net: from, to (azimuth, elevation, how far out), thickness
LONG = [((-8, 14, 1.02), (34, 6, 1.04), .021), ((-56, 4, 1.05), (-30, 52, 1.06), .020), ((62, 44, 1.04), (76, 86, 1.02), .020), ((-100, 30, 1.05), (-108, 70, 1.05), .021), ((112, 4, 1.06), (150, 24, 1.05), .021), ((-170, 24, 1.03), (-132, 58, 1.05), .020),
        ((-140, -24, 1.04), (-100, -10, 1.06), .020),
        ((-52, 52, .55), (-94, 50, 1.95), .033), ((-146, 46, .60), (-108, 24, 1.66), .025), ((66, 44, .60), (112, 14, 1.74), .030), ((150, 66, .62), (-172, 68, 1.44), .023)]      # the last four stand far out of the net: a crossed pair on his right, one dragging out of the sagging side


def sag(p):
    """The net has given way on his left: everything there hangs lower and further out; the top is pressed down."""
    q = p.copy()
    w = sm(.0, .58, p[:, 0]) * sm(2.36, 1.72, p[:, 2])
    q += w[:, None] * (.08, .03, -.15)
    q[:, 2] -= .10 * sm(2.30, 2.74, p[:, 2])
    return q


def on_load(az, el, k=1.0):
    return LC + polar(az, el) * LR * k


def load(M):
    """The net of bones: core, skulls, long bones, ropes. Returns {name: (high, low, bone)}."""
    out, r = {}, S.rng(81)
    core = S.ball('core', LC, LR * .93, seg=48)
    K.remesh(core, .02)
    K.displace(core, .03, 4, 3, 82)
    mg.set_mat(core, M['sack'])
    kinds = [skull_kind(i, M) for i in range(3)]
    bits = []
    for i in range(110):                                                 # small bones fill the gaps, baked on the core
        az, el = r.uniform(0, 360), math.degrees(math.asin(r.uniform(-.75, .98)))
        p = on_load(az, el, r.uniform(.94, 1.0))
        n = polar(az, el)
        a = unit(np.cross(n, r.normal(size=3)))
        h = r.uniform(.08, .17)
        w = r.uniform(.016, .027)
        bits.append(S.tube('bit', [p - a * h - n * h * .25, p + n * .02, p + a * h - n * h * .25], [w * 1.5, w, w * 1.6], seg=8, sub=10, mat=M['old']))
    thin = []
    for o, _ in kinds:                                                   # and more skulls look out between the others
        o = mg.util.dup(o, 'thin')
        d = o.modifiers.new('d', 'DECIMATE')
        d.ratio = .22
        o = mg.util.apply_mods(o)
        o.data.materials[0] = M['old']                                   # deep in the net everything is dark
        thin.append(o)
    for i, (az, el) in enumerate(((-55, 8), (4, 22), (72, 8), (-95, 36), (112, 38), (-145, 10), (146, 8), (178, 20), (-178, -14), (-140, -34), (138, -34), (104, 4), (-106, 14), (0, 84), (60, 80), (-150, 52), (128, 54), (20, 52))):
        n = polar(az, el)
        bits.append(put_at(mg.util.dup(thin[i % 3], 'inner'), looking(n + r.normal(0, .12, 3), r.uniform(-40, 40)), r.uniform(1.05, 1.5), on_load(az, el, 1.0) - n * .10))
    mg.util.remove(thin)
    hi = mg.util.join([core] + bits, 'core')
    low = B.make_low(hi, 440, voxel=.032)
    low = cull(low, ((co(low) - LC) @ (0, 1, .25)) < -.40)               # only what lies deep inside his back is cut away
    core = hi
    K.finish(hi)
    out['core'] = [hi, low, ['load']]
    his, los = {1: [], 2: []}, {1: [], 2: []}
    for i, (az, el, size, roll, kind, aside, up) in enumerate(SKULLS):
        n = polar(az, el)
        at = on_load(az, el) - n * .045
        Q = looking(polar(az + aside, np.clip(el + up, -40, 62)), roll)
        hi, lo = (put_at(mg.util.dup(o, f'skull{i}'), Q, size / .21, at) for o in kinds[kind])
        p = co(lo)
        cull(lo, np.linalg.norm((p - LC) / LR, axis=1) < .91)
        b = 2 if at[2] > 2.14 else 1
        his[b].append(hi)
        los[b].append(lo)
    mg.util.remove([o for k in kinds for o in k])
    solid = bvh(core, *his[1], *his[2])
    for i, (a, b, w) in enumerate(LONG):
        out_ = b[2] > 1.3
        a, b = on_load(*a), on_load(*b)
        bow = unit((a + b) / 2 - LC)
        k = 1.7
        e = w * k
        d = unit(b - a)
        s = unit(np.cross(d, bow))
        q = [a, a * .7 + b * .3 + bow * .012, (a + b) / 2 + bow * .016, a * .3 + b * .7 + bow * .010, b]
        hi = K.fuse([S.tube('lb', q, [e, w * 1.1, w, w * 1.08, e], seg=12, sub=26)] + [S.ball('kn', c + s * e * .62 * x, (e * .95,) * 3) for c in (a, b) for x in (-1, 1)], .0075, 'long')
        K.displace(hi, .005, 14, 3, 90 + i, 'ridged')
        K.displace(hi, .008, 5, 2, 91 + i, vector=True)
        mg.set_mat(hi, M['bone' if i % 3 else 'old'])
        K.finish(hi)
        lo = tri(S.tube('long_lo', q, [e * 1.22, w * 1.15, w * 1.08, w * 1.15, e * 1.22], sub=4, seg=5, caps=True))
        b_ = 2 if (a + b)[2] / 2 > 2.14 else 1
        his[b_].append(hi)
        los[b_].append(lo)
    for b in (1, 2):
        out[f'bones{b}'] = [mg.util.join(his[b], f'bones{b}'), mg.util.join(los[b], f'bones{b}_low'), f'load_{b}']
    tree = bvh(out['bones1'][0], out['bones2'][0], core)
    ropes = []
    lines = [(a, w, -46, 82) for w in (-1, 1) for a in np.arange(0, 360, 60) + (12 if w > 0 else 38)]
    for i, (a0, w, e0, e1) in enumerate(lines):
        n = 46
        e = np.linspace(e0, e1, n)
        a = a0 + w * 105 * (np.linspace(0, 1, n) - .5) + 5 * np.sin(np.linspace(0, 7, n) + i)
        D = np.array([polar(x, y) for x, y in zip(a, e)]) * LR
        s = np.ones(n)
        for j in range(n):
            h = tree.ray_cast(Vector(LC + D[j] * 1.8), Vector(unit(-D[j])), 2.0)
            if h[0]:
                s[j] = np.linalg.norm(np.array(h[0]) - LC) / np.linalg.norm(D[j])
        s = np.clip(s, .95, 1.34)
        for _ in range(60):                                              # the rope is taut: it bridges the hollows
            s[1:-1] = np.maximum(s[1:-1], (s[:-2] + s[2:]) / 2 - .0006)
        q = LC + D * s[:, None] + unit(D) * .012
        keep = ~((q[:, 1] < .10) & (q[:, 2] < 1.98))                      # the part between the load and his back is never seen
        q = q[np.nonzero(keep)[0].min():]
        if len(q) > 8:
            ropes.append(strand(f'net{i}', q[::3] if len(q) % 3 == 1 else np.vstack([q[::3], q[-1:]]), None, M['rope'], seg=3, sub=max(5, len(q) // 4), rope=.0185))
    top = on_load(0, 84, 1.12) + (0, .05, .0)
    for i in range(3):                                                   # gathered and knotted on top
        c = [top + (math.cos(a) * .075, math.sin(a) * .06, .012 * math.sin(2 * a + i) + i * .022 - .03) for a in np.linspace(0, 2 * np.pi * .93, 10) + i * 1.9]
        ropes.append(strand(f'knot{i}', c, None, M['rope'], seg=3, sub=7, rope=.020))
    hi, lo = joined(ropes, 'net')
    out['net'] = [hi, lo, ['load']]
    for hi, lo, _ in out.values():
        for x in (hi, lo):
            set_co(x, sag(co(x)))
    return out, bvh(out['bones1'][0], out['bones2'][0], out['core'][0])


def candles(M, tree):
    """Burnt-out stubs in frozen wax on the skulls."""
    pairs = []
    for i, (az, el, h, w) in enumerate(((-16, 58, .13, .036), (-3, 60, .08, .030), (30, 50, .10, .034), (-110, 52, .11, .034), (160, 62, .09, .032))):
        b = cast(tree, on_load(az, el, 1.9), LC, -.012)
        hi = K.fuse([S.candle('cd', b, w, h, 6, 95 + i), S.ball('pool', b + (0, 0, -.004), (w * 2.3, w * 2.1, w * .75)), S.wax_drips('dr', [b + (math.cos(a) * w * 1.9, math.sin(a) * w * 1.7, -.004) for a in np.arange(0, 6.2, 1.1) + i], (.05, .13), (.009, .014), 97 + i)], .0062, 'candle')
        mg.set_mat(hi, M['wax'])
        lo = S.tube('cd_lo', [b + (0, 0, -.045), b + (0, 0, -.005), b + (0, 0, .022), b + (0, 0, h)], [w * 2.0, w * 2.25, w * 1.25, w * 1.05], sub=4, section=[(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * np.pi, 5, endpoint=False)])
        pairs.append((hi, tri(lo)))
    return joined(pairs, 'candles')


# --- iron, leather, rags ---------------------------------------------------------------------------------------------
def padding(M):
    """What the load rides on: a rolled hide across the nape with two bolsters down the back, tied with rope, and the yoke in front of it.
    It closes the gap between net and nape that used to open when he bends."""
    roll = [(-.55, .06, 1.99), (-.40, .00, 2.10), (-.20, -.05, 2.17), (0, -.075, 2.19), (.21, -.05, 2.165), (.42, .01, 2.09), (.56, .07, 1.97)]
    ob = [S.tube('roll', roll, [(.080, .085), (.115, .120), (.125, .120), (.118, .112), (.128, .122), (.112, .118), (.078, .085)], seg=24, sub=60),
          S.tube('fill', [(-.40, .16, 2.02), (0, .12, 2.10), (.40, .16, 2.00)], [(.14, .15), (.16, .15), (.14, .15)], seg=20, sub=30)]
    for m in (-1, 1):
        ob.append(S.tube('bol', [(.42 * m, .10, 2.02), (.47 * m, .27, 1.80), (.43 * m, .36, 1.56), (.34 * m, .38, 1.36)], [.115, .125, .112, .070], seg=18, sub=30))
    o = K.fuse(ob, .0125, 'pad', smooth_it=2)
    K.displace(o, .022, 3.4, 2, 141, vector=True)
    K.displace(o, .016, 7, 3, 142, 'ridged', stretch=(.55, 1.2, 1.2))
    p, n = co(o), normals(o)
    ties = (-.44, -.27, -.09, .12, .30, .47)
    x = p[:, 0] + .022 * np.sin(p[:, 2] * 14) + .015 * noise.fbm(p, 5, 2, 143)
    near_ = np.min([np.abs(x - c) for c in ties], 0)
    front = sm(.22, .10, p[:, 1])
    set_co(o, p - n * (front * .026 * np.exp(-(near_ / .024) ** 2))[:, None])      # the rope cuts in
    mg.set_mat(o, M['pad'])
    lo = B.make_low(o, 380)
    T = bvh(o)
    S_ = S.spline(np.array(roll), 60)
    ex = []
    for i, c in enumerate(ties):
        k = S_[np.abs(S_[:, 0] - c).argmin()]
        q = [cast(T, k + np.array([.05 * math.sin(a * 2 + i), -math.cos(a) * .5, math.sin(a) * .5]), k, .004) for a in np.linspace(-.9, 2.0, 12)]
        ex.append(S.rope(f'tie{i}', q, .0135, 3, pitch=5.0, seg=8, mat=M['rope']))
    hi = mg.util.join([o] + ex, 'pad')
    # the yoke: a bent, split beam with iron ends
    y = [(-.66, .02, 2.08), (-.42, -.105, 2.195), (-.16, -.180, 2.255), (.12, -.180, 2.260), (.40, -.110, 2.205), (.60, -.005, 2.115)]
    w = [.034, .044, .047, .044, .046, .036]
    beam = K.fuse([S.tube('beam', y, w, sub=44, section=SQ)], .0085, 'yoke', smooth_it=0, mat=M['yoke'])
    K.chip(beam, 46, (.015, .04), .45, 145)
    K.displace(beam, .009, 6, 3, 146, 'ridged', stretch=(.3, 1.3, 1.3))
    K.displace(beam, .014, 3, 2, 147, vector=True)
    ends = []
    for a, b, k in ((0, 1, .14), (5, 4, .16), (2, 3, .5)):
        a, b = np.array(y[a]), np.array(y[b])
        c, d = a + (b - a) * k, unit(b - a)
        ends.append(S.tube('band', [c - d * .030, c + d * .030], [.057, .057], sub=6, section=SQ, mat=M['chain']))
    ylo = S.tube('yoke_lo', y, np.array(w) * 1.10, sub=9, section=[(1, 1), (-1, 1), (-1, -1), (1, -1)], caps=True)
    return (hi, lo), (mg.util.join([beam] + ends, 'yoke'), tri(ylo))


def clapper(t, M):
    """Clapper of a great bell, built along +Z with the grip at the origin; returned in the fist of the rest pose."""
    prof = [(.006, -.150), (.030, -.140), (.034, -.05), (.032, .10), (.034, .45), (.042, .80), (.056, .96), (.095, 1.06), (.170, 1.15), (.212, 1.24), (.218, 1.30), (.190, 1.39), (.128, 1.46), (.088, 1.50), (.078, 1.55), (.070, 1.60), (.006, 1.605)]
    ob = [S.lathe('cl', prof, seg=56, n=120, wobble=.012, seed=101), S.tube('eye', [(math.cos(a) * .062, 0, -.185 + math.sin(a) * .072) for a in np.linspace(0, 2 * np.pi, 12, endpoint=False)], .026, seg=10, sub=36, closed=True),
          S.tube('col', [(math.cos(a) * .056, math.sin(a) * .056, .93) for a in np.linspace(0, 2 * np.pi, 12, endpoint=False)], .017, seg=10, sub=36, closed=True), S.tube('col2', [(math.cos(a) * .087, math.sin(a) * .087, 1.50) for a in np.linspace(0, 2 * np.pi, 12, endpoint=False)], .020, seg=10, sub=36, closed=True),
          S.tube('collar', [(math.cos(a) * .112, math.sin(a) * .112, 1.045 + .016 * math.cos(a + 1)) for a in np.linspace(0, 2 * np.pi, 12, endpoint=False)], [(.022, .040)] * 12, sub=40, closed=True, section=SQ, up=(0, 0, 1))]
    o = K.fuse(ob, .0105, 'clapper')
    ball = lambda P, N: sm(.95, 1.1, P[:, 2])
    # a hundred years on one side of the bell: a flat, mushroomed strike face, a smaller one opposite, and the weight hangs off the axis
    q = co(o)
    b = sm(1.06, 1.14, q[:, 2]) * sm(1.50, 1.42, q[:, 2])
    side = np.array([-FACE[1], FACE[0]])
    u, v = q[:, :2] @ FACE, q[:, :2] @ side
    v = v * (1 + b * (.10 + .10 * np.exp(-((u - .15) / .04) ** 2) + .05 * np.sign(v)))
    q[:, 2] += b * (.05 * np.exp(-((u - .15) / .05) ** 2) * (q[:, 2] - 1.28) / .2 + .035 * v / .2)
    wav = .012 * noise.fbm(q, 9, 3, 109)
    u = u - b * np.maximum(u - .164 - wav, 0) * .93 + b * np.maximum(-u - .195 - wav, 0) * .75
    q[:, :2] = np.outer(u, FACE) + np.outer(v, side)
    set_co(o, q)
    face = lambda P, N: sm(.12, .15, np.abs(P[:, :2] @ FACE)) * sm(1.12, 1.18, P[:, 2]) * sm(1.46, 1.40, P[:, 2])
    K.dent(o, 5, (.08, .13), .10, 110, face)
    K.dent(o, 14, (.07, .13), .13, 102, ball)
    K.chip(o, 40, (.02, .055), .35, 103)
    K.displace(o, .012, 9, 3, 104, 'ridged', mask=ball)
    K.displace(o, .006, 18, 3, 105)
    K.displace(o, .020, 1.6, 2, 106, vector=True)                          # bent by a hundred years of blows
    mg.set_mat(o, M['clap'])
    paint(o, M['strike'], lambda c: (np.abs(c[:, :2] @ FACE + .01) + .05 * noise.fbm(c, 9, 3, 107) > .132) & (np.abs(c[:, 2] - 1.28) + .10 * noise.fbm(c, 7, 2, 108) < .16))
    w = [S.tube('grip', [(math.cos(a) * .040, math.sin(a) * .040, -.09 + .042 * a / 6.283) for a in np.linspace(0, 6.283 * 8.5, 90)], [(.008, .022)] * 90, seg=8, sub=260, up=(0, 0, 1), mat=M['leather'])]
    lo = B.make_low(o, 430)
    hi = mg.util.join([o] + w, 'clapper')
    for x in (hi, lo):
        S.deform(x, lambda P, N: P @ np.array([[1.0, 0, 0], [0, 0, 1], [0, -1, 0]]) + fist(t, -1))      # +Z becomes -Y
    return hi, lo


def straps(M, body, solid):
    """Two hide straps carry the load; a chain runs from the shoulder to the hip."""
    pairs = []
    for s, m in SIDES:
        q = [(.27, .06, 2.16), (.33, -.10, 2.12), (.335, -.26, 1.96), (.31, -.40, 1.72), (.33, -.40, 1.48), (.42, -.18, 1.34), (.44, .10, 1.36)]
        c = np.array([near(body, np.array(p) * (m, 1, 1), .012)[0] for p in S.spline(np.array(q), 14)])
        c[0] = np.array(q[0]) * (m, 1, 1)
        for _ in range(3):
            c[1:-1] = (c[:-2] + 2 * c[1:-1] + c[2:]) / 4
        c[1:] = [q_ + n_ * .013 for q_, n_ in (near(body, p, 0) for p in c[1:])]
        nrm = np.array([near(body, p, 0)[1] for p in c])
        for _ in range(3):
            nrm[1:-1] = unit(nrm[:-2] + 2 * nrm[1:-1] + nrm[2:])
        for name, seg_, sec, mat in (('strap', 40, SQ, M['harness']), ('strap_lo', 11, [(1, 1), (-1, 1), (-1, -1), (1, -1)], None)):
            path = S.spline(c, seg_)
            nn = unit(S.spline(nrm, seg_))
            T = unit(np.gradient(path, axis=0))
            side = unit(np.cross(T, nn))
            nn = np.cross(side, T)
            w = .056 * (1 + .10 * np.sin(np.linspace(0, 9, seg_) + m))
            v = np.concatenate([path[i] + np.outer([a for a, _ in sec], side[i]) * w[i] + np.outer([b for _, b in sec], nn[i]) * .015 for i in range(seg_)])
            k = len(sec)
            f = [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for i in range(seg_ - 1) for j in range(k)]
            o = S._fix(mg.util.new_obj(name, v, f, mat))
            if mat:
                hi = o
            else:
                pairs.append([hi, tri(o)])
        for j in (3, 7, 10):                                               # studs
            pairs[-1][0] = mg.util.join([pairs[-1][0], S.ball('stud', c[j] + nrm[j] * .018, (.020, .020, .016), mat=M['chain'])], 'strap')
    return joined(pairs, 'straps')


def cross_chain(M, body):
    q = [(-.36, -.10, 2.12), (-.30, -.34, 1.92), (-.16, -.46, 1.66), (.04, -.52, 1.42), (.24, -.50, 1.22), (.40, -.30, 1.06)]
    c = [near(body, p, .012)[0] for p in S.spline(np.array(q), 9)]
    return S.chain('cross', c, .150, .0235, seg=7, ring=16, jitter=14, seed=7, mat=M['chain'])


def nails(M, body, solid):
    """Coffin nails: two in his own shoulder, one through the strap, one in the borrowed forearm's seam."""
    out = []
    for i, (p, d, L, h) in enumerate((((-.60, -.02, 2.06), (.35, .10, -1), .34, .036), ((-.50, -.17, 2.09), (.10, .45, -1), .30, .033), ((-.70, -.12, 1.98), (1, .25, -.55), .30, .031), ((.33, -.16, 2.12), (-.15, .3, -1), .24, .028))):
        d = unit(np.array(d, float))
        b = cast(body, np.array(p) - d * .4, np.array(p) + d * .5, 0)
        out.append(S.nail(f'nail{i}', b - d * L * .55, d, L, h, bend=.25, seed=110 + i, mat=M['chain']))
    return mg.util.join(out, 'nails')


def belt(M, body):
    a = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    q = []
    for x in a:
        z = 1.00 - .115 * max(0, math.cos(x)) ** 1.5 + .012 * math.sin(3 * x)
        q.append(cast(body, (math.sin(x) * .9, .04 - math.cos(x) * .9, z), (0, .04, z), .016))
    q = np.array(q)
    hi = S.tube('belt', q, [(.019, .062)] * 40, sub=120, closed=True, section=SQ, up=(0, 0, 1), mat=M['harness'])
    lo = S.tube('belt_lo', q[::3], [(.021, .062)] * len(q[::3]), sub=16, closed=True, section=[(1, 1), (-1, 1), (-1, -1), (1, -1)], up=(0, 0, 1))
    b = near(body, (.03, -.56, .90), .03)[0]
    plate = S.plate('buckle', [(-.085, .075), (.07, .085), (.095, .0), (.075, -.085), (-.06, -.09), (-.10, -.01)], .022, seed=112, loc=b + (0, -.020, 0), rot=(12, 0, 0), curl=(1.5, 0), mat=M['iron'])
    K.dent(plate, 8, (.02, .05), .2, 113)
    pl = tri(S.tube('buckle_lo', [b + (0, .0, 0), b + (0, -.036, .006)], [.092, .086], sub=2, section=[(math.cos(x), math.sin(x)) for x in np.linspace(0, 2 * np.pi, 7, endpoint=False)]))
    return joined([(hi, tri(lo)), (plate, pl)], 'belt')


def rags(M):
    """Hide apron in front, torn wool behind."""
    def row(z, rx, ry, a0, a1, yc=.0, tilt=0.0, n=13):
        a = np.radians(np.linspace(a0, a1, n))
        return np.stack([np.sin(a) * rx, yc - np.cos(a) * ry, z + tilt * np.linspace(0, 1, n)], 1)
    f = S.cloth('apron', [row(.93, .40, .47, -50, 46, .02), row(.74, .43, .52, -46, 44, .06, .02), row(.32, .42, .50, -44, 40, .06, .06)], res=(90, 50), folds=4, fold_amp=.026, torn=.28, rips=5, holes=3, thick=.016, seed=121, mat=M['hide'])
    b = S.cloth('rag', [row(1.00, .41, .34, 118, 244, .03), row(.70, .47, .43, 116, 246, .03, -.02), row(.26, .50, .50, 118, 240, .03, .05)], res=(100, 56), folds=6, fold_amp=.036, torn=.34, rips=7, holes=4, thick=.014, seed=122, mat=M['rag'])
    ax = lambda p: np.column_stack([p[:, 0] * 0, p[:, 0] * 0 + .05, p[:, 2]])
    # stitched patch and a row of nails on the apron
    tf = bvh(f)
    pt = [cast(tf, (x, -1.2, z), (x, 0, z), .004) for x, z in ((-.20, .74), (.02, .77), (.04, .58), (-.17, .55))]
    patch = S._fix(mg.util.new_obj('patch', pt, [(0, 1, 2, 3)], M['leather']))
    K_ = patch.modifiers.new('s', 'SUBSURF')
    K_.subdivision_type, K_.levels, K_.render_levels = 'SIMPLE', 4, 4
    mg.util.apply_mods(patch)
    p = co(patch)
    set_co(patch, np.array([cast(tf, (q[0] + .006 * math.sin(q[2] * 60), -1.2, q[2]), (q[0], 0, q[2]), .006) for q in p]))
    S.solidify(patch, .012, 0)
    lf = one_sided(f, 420, ax)
    lb = one_sided(b, 420, ax)
    return (mg.util.join([f, patch], 'apron'), lf), (b, lb)


def small_bell(M):
    c = BELL_AT + (0, .035, -.235)
    prof = [(.006, .115), (.040, .108), (.066, .082), (.074, .030), (.084, -.030), (.108, -.080), (.128, -.105), (.120, -.115), (.100, -.095), (.070, -.030), (.055, .04), (.006, .085)]
    h = S.lathe('bl', prof, seg=56, wobble=.004, seed=131)
    h = K.fuse([h] + [S.tube('bd', [(math.cos(a) * r, math.sin(a) * r, z) for a in np.linspace(0, 2 * np.pi, 20, endpoint=False)], w, seg=8, sub=60, closed=True) for z, r, w in ((-.082, .110, .007), (-.02, .083, .005), (.06, .071, .005))] + [S.tube('ey', [(-.03, 0, .10), (-.024, 0, .150), (.024, 0, .150), (.03, 0, .10)], .012, seg=8, sub=18)], .0062, 'bell')
    K.boolean(h, S.tube('w', [(.02, -.30, -.16), (.03, -.16, -.06), (.00, -.10, .02)], [.034, .018, .003], seg=6, sub=10))
    K.dent(h, 8, (.03, .06), .18, 132)
    S.place(h, c, (4, 3, 30))
    mg.set_mat(h, M['bronze'])
    tongue = S.ball('tg', c + (.02, .01, -.125), (.030, .030, .036), mat=M['chain'])
    lo = S.lathe('bl_lo', [(.010, .150), (.048, .108), (.072, .070), (.084, -.030), (.132, -.108), (.088, -.090)], seg=10, smooth_profile=False, loc=c)
    ch, cl = chain_pair('bch', [BELL_AT + (0, -.05, .05), BELL_AT + (0, .0, .0), BELL_AT + (0, .035, -.10)], M['chain'], .085, .014, 133)
    return (mg.util.join([h, tongue], 'bell'), tri(lo)), (ch, cl)


def charm(M, kinds):
    """A small skull hangs from his belt."""
    hi, lo = kinds
    at = CHARM_AT + (.01, -.055, -.21)
    Q = looking(polar(30, 4), 9)
    for o in (hi, lo):
        put_at(o, Q, .95, at)
    a, b = strand('cord', [CHARM_AT + (0, .03, .03), CHARM_AT + (.0, -.03, -.05), at + (0, .01, .08)], None, M['rope'], seg=3, sub=4, rope=.013)
    return mg.util.join([hi, a], 'charm'), mg.util.join([lo, b], 'charm_low')


def irons(t, M, armR, armL):
    """Chain round the right forearm, shackle and torn chain at the left wrist."""
    out = {}
    el, wr = R.J(t, 'forearm_R'), R.J(t, 'hand_R')
    d = unit(wr - el)
    e1 = np.array([0, -1.0, 0])
    e2 = np.cross(d, e1)
    tree = bvh(armR)
    q = []
    for u in np.linspace(0, 1, 26):
        a = u * 2 * np.pi * 1.45 + .6
        c = el + d * np.linalg.norm(wr - el) * (.26 + .50 * u)
        q.append(cast(tree, c + (e1 * math.cos(a) + e2 * math.sin(a)) * .5, c, .018))
    out['wrap'] = chain_pair('wrap', q, M['chain'], .160, .0245, 9, ring=8)
    el, wr = R.J(t, 'forearm_L'), R.J(t, 'hand_L')
    d = unit(wr - el)
    c = wr - d * .055
    e2 = np.cross(d, e1)
    ring = [c + e1 * math.cos(a) * .100 + e2 * math.sin(a) * .094 for a in np.linspace(0, 2 * np.pi, 16, endpoint=False)]
    hi = [S.tube('shackle', ring, [(.015, .036)] * 16, sub=64, closed=True, section=SQ, up=d, mat=M['iron']), S.box('lug', c + (0, 0, -.115), (.05, .07, .05), taper=.8, cuts=2, mat=M['iron'])]
    lo = S.tube('shackle_lo', ring[::2], [(.017, .037)] * 8, sub=9, closed=True, section=[(1, 1), (-1, 1), (-1, -1), (1, -1)], up=d)
    out['shackle'] = (mg.util.join(hi, 'shackle'), tri(lo))
    k = [R.J(t, 'tail_1'), R.J(t, 'tail_2'), R.J(t, 'tail_2', 1)]
    out['links'] = chain_pair('links', [k[0] + (0, 0, .02), *k], M['chain'], .125, .0195, 10)
    return out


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

    tr, lo, extra, body = trunk(t, M)
    limbs = {s: (arm(t, s, m, M), hand(t, s, m, M), leg(t, s, m, M)) for s, m in SIDES}
    st = make(graft_staples, t, M, limbs['_L'][0], tr) or []
    skin = bvh(tr, limbs['_L'][0], limbs['_R'][0])
    lo_L = B.make_low(limbs['_L'][0], 620)
    ch = make(cross_chain, M, skin)
    put('trunk', (mg.util.join([tr] + extra + ([ch] if ch else []), 'trunk'), lo), bone=['hips', 'spine', 'chest', 'neck', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R', 'belly'], power=4, smooth=4, cage=.050)
    for s, m in SIDES:
        a, h, l = limbs[s]
        put('arm' + s, (mg.util.join([a] + st, 'arm_L'), lo_L) if m > 0 else a, 0 if m > 0 else 560, bone=['clavicle' + s, 'upperarm' + s, 'forearm' + s, 'hand' + s], power=5, smooth=4, **(dict(cage=.034) if m > 0 else {}))
        put('hand' + s, h, 430 if m > 0 else 340, bone=['hand' + s, 'forearm' + s] + (['fingers_L'] if m > 0 else []), power=6, texel=1.1)
        put('leg' + s, l, 490, bone=['hips', 'thigh' + s, 'shin' + s, 'foot' + s, 'toe' + s], power=5, smooth=3, texel=.85)
    h = make(head, M)
    if h:
        put('head', h[0], bone='head', texel=1.5)
        put('jaw', h[1], bone='jaw', texel=1.4)
        put('cap', h[2], bone='head', texel=1.4, cage=.016)
    got = make(load, M)
    if got:
        for n, (hi, lo, b) in got[0].items():
            put(n, (hi, lo), bone=b, texel=dict(core=.95, net=.6).get(n, 1.15), cage=dict(core=.05, net=.022).get(n, .035))
        put('candles', make(candles, M, got[1]), bone='load_2', texel=.8, cage=.03)
        put('nails', make(nails, M, skin, got[1]), 100, bone='chest', texel=.8)
    g = make(padding, M)
    if g:
        put('pad', g[0], bone='chest', texel=.85, cage=.035)
        put('yoke', g[1], bone='chest', texel=.8, cage=.02)
    put('clapper', make(clapper, t, M), bone='clapper', texel=1.0, cage=.03)
    put('straps', make(straps, M, skin, None), bone=['chest', 'load', 'spine'], power=3, texel=.9, cage=.024)
    put('belt', make(belt, M, body), bone='hips', texel=.8, cage=.024)
    g = make(rags, M)
    if g:
        put('apron', g[0], bone=['hips', 'apron'], power=3, texel=.8)
        put('rag', g[1], bone=['hips', 'rag'], power=3, texel=.7)
    g = make(small_bell, M)
    if g:
        put('bell', g[0], bone='bell_2', texel=1.1, cage=.03)
        put('bellchain', g[1], bone='bell_1', texel=.7)
    put('charm', make(charm, M, skull_kind(1, M)), bone='charm_1', texel=1.0)
    for k, g in (make(irons, t, M, limbs['_R'][0], limbs['_L'][0]) or {}).items():
        put(k, g, bone=dict(wrap='forearm_R', shackle='forearm_L', links=['tail']).get(k), texel=.75, cage=.022)
    for p in P:
        if not p['name'].startswith(('bones', 'core')):
            K.finish(p['high'])
        mg.log(f"{p['name']}: high {mg.util.tri_count(p['high'])} low {p['tris'] or mg.util.tri_count(p['low'])}")
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] or mg.util.tri_count(p['low']) for p in P), 'bones', len(t))
    if bad:
        mg.log('BROKEN PARTS', bad)


def bake():
    pack = B.pack
    B.pack = lambda tri_, isl, margin=.004, grid=320: pack(tri_, isl, margin, 640)     # half the cell size: many small charts waste less
    atlas = B.uv_atlas
    B.uv_atlas = lambda *a, **k: atlas(*a, **{**k, 'want': .30})                        # smaller charts only pack worse
    B.bake(mg.Parts.load(), ID, WORK, size=1024, ao_samples=20, ao_dist=.45, ao_mul=.36, topdown=.2, uv_margin=.0017)


# --- animation -------------------------------------------------------------------------------------------------------
# The clapper leads, the hands follow. (side, forward, up) in metres in front of the figure: cp = right fist on the shaft, cd = where the ball lies from there,
# cg = 1 the ball rests on the floor (its height is ignored), cw = 1 clapper leads .. 0 the arm is posed by its joints and carries it,
# two = 1 the left fist holds the shaft too, lg metres towards the ball; eR, eL = where the elbows point; fing = curl of the left fingers.
EXTRA = dict(cp=(-.80, -.02, .74), cd=(-.30, -1, -.4), cw=1.0, cg=1.0, two=0.0, lg=.42, eR=(-.45, -.9, -.1), eL=(.9, -.2, -.5), fing=8.0)
UPV = Vector((0, 0, 1))
SKIN = None                                                            # set by rig(): the bound mesh in numpy


class Act(A.Clip):
    """Clip with the channels of EXTRA. post(R, clip, frames) runs last."""

    def __init__(self, *a, post=None, **k):
        super().__init__(*a, **k)
        base = dict(k.get('base') or {})
        full = [(t, {**EXTRA, **base, **p}, e) for t, p, e in self.keys]
        self.x = SimpleNamespace(keys=full, loop=self.loop)
        self.keys = [(t, {b: v for b, v in p.items() if b not in EXTRA}, e) for t, p, e in full]
        self.post = post


def vec(v):
    return Vector((float(v[0]), -float(v[1]), float(v[2])))


def grab(Rg, P, s, p, axis, w, pole, mem, bend=62):
    """Fist s closes at point p round something that runs along `axis` (thumb side): the forearm rolls first, the wrist bends for the rest.
    Returns (point where the fist really is, its rotation from rest)."""
    up, fo, ha = 'upperarm' + s, 'forearm' + s, 'hand' + s
    old = {b: P[b].copy() for b in (up, fo, ha)}
    g0, h0, a0 = Vector(fist(Rg.t, 1 if s == '_L' else -1)), Rg.head[ha], Vector((0, -1, 0))
    wrist, ang = p.copy(), mem[s]
    for _ in range(6):
        Rg.two_bone(P, up, fo, wrist, pole)
        Q = P[fo].to_3x3() @ Rg.rest[fo].to_3x3().inverted()
        f = (Q @ Rg.dir[fo]).normalized()
        a = Q @ a0
        pa, pd = a - f * a.dot(f), axis - f * axis.dot(f)
        x = math.atan2(f.dot(pa.cross(pd)), pa.dot(pd)) if pd.length > 1e-3 else mem[s]
        x += round((mem[s] - x) / (2 * math.pi)) * 2 * math.pi
        x = max(-2.1, min(2.1, x))
        k = min(1, pd.length / .4)                                      # no roll to be read from a shaft that runs along the forearm
        ang = mem[s] + (x - mem[s]) * k
        Q2 = Quaternion(f, ang).to_matrix() @ Q
        q = (Q2 @ a0).rotation_difference(axis)
        if q.angle > math.radians(bend):
            q = Quaternion(q.axis, math.radians(bend))
        T = q.to_matrix() @ Q2
        wrist = p - T @ (g0 - h0)
    mem[s] = ang
    M = (Quaternion(f, ang * .5).to_matrix() @ P[fo].to_3x3()).to_4x4()
    M.translation = P[fo].translation
    P[fo] = M
    M = (T @ Rg.rest[ha].to_3x3()).to_4x4()
    M.translation = Rg.carry(P, ha).translation
    P[ha] = M
    if w < .999:
        for b in (up, fo, ha):
            q = old[b].to_quaternion().slerp(P[b].to_quaternion(), w)
            P[b] = Matrix.Translation(Rg.carry(P, b).translation) @ q.to_matrix().to_4x4()
    D = P[ha] @ Rg.rest[ha].inverted()
    return D @ g0, D.to_3x3()


def on_floor(p, d, cg):
    """Direction of the clapper from grip p: resting on the floor (cg = 1), and never under it."""
    low = max((BALL_R * .97 - p.z) / BALL, (.08 - p.z) / TIP)
    z = max(low * cg + d.z * (1 - cg), low)
    z = max(-.985, min(.985, z))
    h = Vector((d.x, d.y, 0))
    h = h.normalized() if h.length > 1e-3 else Vector((0, -1, 0))
    return h * math.sqrt(1 - z * z) + UPV * z


def hold(Rg, clip, frames):
    tr = {k: A._Track(clip.x, k, EXTRA[k]) for k in EXTRA}
    N, mem = len(frames) - 1, {'_L': 0.0, '_R': 0.0}
    lag = clip.overlap * .7 / clip.duration if clip.loop else 0
    a0 = Vector((0, -1, 0))
    free = clip.name == 'spawn'
    for lap in range(2 if clip.loop else 1):
        for f, src in enumerate(frames):
            P = dict(src) if clip.loop and not lap else src
            t = f / N
            g = lambda k: tr[k](t - lag if clip.loop else t)
            num = lambda k: float(np.clip(g(k)[0], 0, 1))
            bob = math.sin(2 * math.pi * clip.breathe[1] * t - 1.0) * .006 * clip.breathe[0] if clip.breathe else 0
            p, d, w = vec(g('cp')) + UPV * bob, vec(g('cd')).normalized(), num('cw')
            if not free:
                d = on_floor(p, d, num('cg'))
            at, T = grab(Rg, P, '_R', p, d, w, vec(g('eR')), mem)
            own = T @ a0
            q = Quaternion().slerp(own.rotation_difference(d), w)
            d = q @ own
            if not free:
                d = on_floor(at, d, num('cg') * w)
            M = (own.rotation_difference(d).to_matrix() @ T @ Rg.rest['clapper'].to_3x3()).to_4x4()
            M.translation = at
            P['clapper'] = M
            w2 = num('two')
            if w2 > .001:
                grab(Rg, P, '_L', at + d * float(g('lg')[0]), d, w2, vec(g('eL')), mem)
            else:
                mem['_L'] = 0.0
            c = float(g('fing')[0]) * (1 - w2) + 62 * w2
            Rg.fk(P, 'fingers_L', (0, 0, -c))
    if clip.loop:
        for b in ('upperarm_L', 'forearm_L', 'hand_L', 'fingers_L', 'upperarm_R', 'forearm_R', 'hand_R', 'clapper'):
            frames[N][b] = frames[0][b].copy()


def turn_about(P, bones, o, q):
    M = Matrix.Translation(o) @ q.to_matrix().to_4x4() @ Matrix.Translation(-o)
    for b in bones:
        P[b] = M @ P[b]


def steady(Rg, frames, most=(9, 6)):
    """The load is strapped down: it rattles, but it never tips far enough to open a gap at the nape. most = degrees per bone."""
    for b, mx in zip(('load_1', 'load_2'), most):
        kids = [k for k in Rg.order if k == b or b in lineage(Rg, k)]
        lim = math.radians(mx)
        for P in frames:
            c = Rg.carry(P, b).to_quaternion()
            q = P[b].to_quaternion() @ c.inverted()
            q = -q if q.w < 0 else q
            if q.angle > 1e-4:
                want = Quaternion(q.axis, lim * math.tanh(q.angle / lim))
                turn_about(P, kids, P[b].translation.copy(), want @ q.inverted())


def lift_cloth(Rg, clip, frames):
    """Apron and rag bunch up where they would sink into the floor: the lower bone of the chain gets shorter."""
    n = len(frames)
    for part, b in (('apron', 'apron_2'), ('rag', 'rag_2')):
        i = np.nonzero((SKIN.part == SKIN.names.index(part)) & (SKIN.w[b] > .3))[0]
        for _ in range(3):
            low = np.array([min(0.0, SKIN.verts(P)[i, 2].min() - .004) for P in frames])
            if low.min() > -.006:
                break
            pad = np.r_[low[:1], low[:1], low, low[-1:], low[-1:]]
            low = np.array([.5 * pad[k + 1:k + 4].min() + .5 * pad[k:k + 5].mean() for k in range(n)])
            for P, z in zip(frames, low):
                P[b] = P[b] @ Matrix.Diagonal((1, max(1 + z / max(P[b].translation.z, .1), .45), 1, 1))


_soft = A._springs


def springs(Rg, clip, frames):
    """Replaces A._springs: hands and clapper first, then load, belly, rags and chains."""
    if not isinstance(clip, Act):
        return _soft(Rg, clip, frames)
    hold(Rg, clip, frames)
    _soft(Rg, clip, frames)
    steady(Rg, frames)
    if clip.post:
        clip.post(Rg, clip, frames)


A._springs = springs

STANCE = dict(hips_pos=(0, 0, -.065), hips=(2, 0, 0), spine=(3, 0, 0), chest=(4, 0, 0), neck=(-3, 0, 0), head=(-6, 0, 0), jaw=(0, 0, 0),
              foot_L=(.07, .12, 0, 0, 10), foot_R=(-.07, -.14, 0, 0, 22),
              clavicle_L=(4, 0, -4), upperarm_L=(16, 0, -30), forearm_L=(30, 0, 0), hand_L=(8, 0, 0), clavicle_R=(4, 0, -5), upperarm_R=(0, 0, -34), forearm_R=(16, 0, 0))
SOFT = {'*': dict(stiffness=75, damping=9, gravity=.30, inertia=.55, floor=.04), 'load': dict(stiffness=230, damping=11, gravity=0, inertia=.55, floor=-9), 'belly': dict(stiffness=210, damping=8, gravity=.05, inertia=.30, floor=-9),
        'apron': dict(stiffness=80, damping=9, gravity=.25, inertia=.45, collide=.16, floor=.05), 'rag': dict(stiffness=60, damping=8, gravity=.25, inertia=.6, floor=.05),
        'bell': dict(stiffness=55, damping=2.6, gravity=.9, inertia=.9, floor=.05), 'charm': dict(stiffness=60, damping=3.2, gravity=.9, inertia=.8, collide=.18, floor=.05), 'tail': dict(stiffness=60, damping=3, gravity=.95, inertia=.8, floor=.03)}
HEAD, GROUND, RIGHT, LEFT = 'Socket_Head', 'Socket_Ground', 'Socket_RightHand', 'Socket_LeftHand'


def ev(kind, t, **k):
    return dict(type=kind, t=t, **k)


def attack_events(windup, active, recover, *more, cancel=.78):
    T = windup + active + recover
    return [ev('hit_start', windup / T), ev('hit_end', (windup + active) / T), ev('cancel_window', cancel, end=1.0), *more]


def clips():
    out = []

    def clip(name, sec, keys, **k):
        k.setdefault('base', STANCE)
        k.setdefault('springs', SOFT)
        out.append(Act(name, sec, keys, **k))

    # a mountain that breathes; the load slips, he hitches it up again and every skull rattles
    clip('idle', 3.2, [
        (0, {}),
        (.22, dict(hips_pos=(-.045, 0, -.080), hips=(3, 2, -3), spine=(4, 0, -2), chest=(5, -3, -2), head=(-5, -8, -4), upperarm_L=(19, 0, -31))),
        (.46, dict(hips_pos=(.05, 0, -.095), hips=(4, -3, 4), spine=(6, 0, 3), chest=(9, 2, 5), head=(-9, 12, 5), upperarm_L=(23, 0, -30), clavicle_L=(5, 0, -9), jaw=(7, 0, 0))),
        (.56, dict(hips_pos=(.055, .01, -.150), hips=(7, -3, 4), spine=(10, 0, 3), chest=(14, 2, 5), head=(-13, 10, 4), upperarm_L=(26, 0, -28), clavicle_L=(6, 0, -11), clavicle_R=(6, 0, -10), jaw=(3, 0, 0))),
        (.62, dict(hips_pos=(.02, .0, -.030), hips=(-1, 0, 0), spine=(-3, 0, 0), chest=(-7, 0, -1), head=(3, 2, 0), upperarm_L=(18, 0, -22), clavicle_L=(0, 0, 13), clavicle_R=(0, 0, 11), jaw=(12, 0, 0)), 'out'),
        (.68, dict(hips_pos=(.01, 0, -.100), hips=(4, 0, 0), spine=(6, 0, 0), chest=(8, 0, 0), head=(-11, 0, 0), clavicle_L=(4, 0, -6), clavicle_R=(4, 0, -6), jaw=(2, 0, 0)), 'in'),
        (.80, dict(hips_pos=(0, 0, -.068), chest=(3, 0, 0)))],
        loop=True, breathe=(2.4, 2), noise=.8, events=[ev('sfx_cue', .3, id='enemy.hauler.voice', socket=HEAD), ev('footstep', .68, socket=GROUND)])

    # the ground-shaking walk: the whole weight falls on each foot, the pelvis swings over it, the clapper is dragged along in jerks
    clip('walk', 1.07, [
        (0, dict(hips_pos=(-.01, .03, -.115), hips=(4, -8, -1), spine=(4, 6, 0), chest=(5, 9, 0), head=(-8, -5, 0), upperarm_L=(-6, 0, -28), forearm_L=(26, 0, 0), cp=(-.74, .04, .76), cd=(-.22, -1, 0))),
        (.10, dict(hips_pos=(.05, .02, -.165), hips=(7, -6, -3), spine=(7, 4, 2), chest=(11, 8, 3), head=(-13, -3, 3), upperarm_L=(-4, 0, -28), forearm_L=(24, 0, 0), cp=(-.74, -.02, .74), cd=(-.26, -1, 0))),
        (.32, dict(hips_pos=(.085, 0, -.050), hips=(3, 0, 5), spine=(3, 0, 1), chest=(3, 0, 5), head=(-6, 0, -4), upperarm_L=(14, 0, -29), forearm_L=(34, 0, 0), cp=(-.74, -.10, .77), cd=(-.30, -1, 0))),
        (.50, dict(hips_pos=(.01, .03, -.115), hips=(4, 8, 1), spine=(4, -6, 0), chest=(5, -9, 0), head=(-8, 5, 0), upperarm_L=(36, 0, -26), forearm_L=(46, 0, 0), cp=(-.80, -.04, .76), cd=(-.26, -1, 0))),
        (.60, dict(hips_pos=(-.05, .02, -.165), hips=(7, 6, 3), spine=(7, -4, -2), chest=(11, -8, -3), head=(-13, 3, -3), upperarm_L=(38, 0, -26), forearm_L=(44, 0, 0), cp=(-.82, .02, .72), cd=(-.20, -1, 0))),
        (.82, dict(hips_pos=(-.085, 0, -.050), hips=(3, 0, -5), spine=(3, 0, -1), chest=(3, 0, -5), head=(-6, 0, 4), upperarm_L=(14, 0, -29), forearm_L=(28, 0, 0), cp=(-.80, .08, .77), cd=(-.18, -1, 0)))],
        base={**STANCE, 'foot_L': (0, 0, 0, 0, 8), 'foot_R': (0, 0, 0, 0, 12)}, loop=True, gait=dict(stride=1.4, lift=.14, duty=.62, width=1.12, heel=26, toe=12), overlap=.03,
        events=[ev('footstep', .02, socket=GROUND), ev('footstep', .52, socket=GROUND)])

    # lumbering run, as fast as he moves in the game (3 m/s): head down, the clapper bounces behind
    clip('run', .8, [
        (0, dict(hips_pos=(.0, .02, -.135), hips=(12, -12, -1), spine=(7, 8, 0), chest=(8, 14, 0), head=(-17, -8, 0), upperarm_L=(-30, 0, -24), forearm_L=(48, 0, 0), cp=(-.72, .02, .82), cd=(-.25, -1, -.38), cg=.9)),
        (.12, dict(hips_pos=(.04, .0, -.205), hips=(16, -8, -4), spine=(10, 5, 2), chest=(14, 10, 3), head=(-24, -5, 3), upperarm_L=(-24, 0, -24), forearm_L=(44, 0, 0), cp=(-.72, -.08, .76), cd=(-.30, -1, -.35), cg=1.0)),
        (.36, dict(hips_pos=(.05, .05, -.040), hips=(9, 6, 4), spine=(4, -4, 1), chest=(4, -8, 4), head=(-11, 4, -3), upperarm_L=(24, 0, -24), forearm_L=(60, 0, 0), cp=(-.78, -.12, .88), cd=(-.28, -1, -.22), cg=.0)),
        (.50, dict(hips_pos=(.0, .02, -.135), hips=(12, 12, 1), spine=(7, -8, 0), chest=(8, -14, 0), head=(-17, 8, 0), upperarm_L=(50, 0, -20), forearm_L=(68, 0, 0), cp=(-.80, -.10, .84), cd=(-.22, -1, -.35), cg=.6)),
        (.62, dict(hips_pos=(-.04, .0, -.205), hips=(16, 8, 4), spine=(10, -5, -2), chest=(14, -10, -3), head=(-24, 5, -3), upperarm_L=(52, 0, -20), forearm_L=(64, 0, 0), cp=(-.80, -.02, .74), cd=(-.18, -1, -.35), cg=1.0)),
        (.86, dict(hips_pos=(-.05, .05, -.040), hips=(9, -6, -4), spine=(4, 4, -1), chest=(4, 8, -4), head=(-11, -4, 3), upperarm_L=(0, 0, -26), forearm_L=(52, 0, 0), cp=(-.74, .08, .88), cd=(-.20, -1, -.24), cg=.0))],
        base={**STANCE, 'foot_L': (0, 0, 0, 0, 6), 'foot_R': (0, 0, 0, 0, 8)}, loop=True, gait=dict(stride=2.4, lift=.22, duty=.40, width=1.05, heel=48, toe=14), overlap=.03,
        events=[ev('footstep', .02, socket=GROUND), ev('footstep', .52, socket=GROUND)])

    # the great slam: both fists, a long climb over the head, two and a half frames down, and then he has to dig it out again
    T, wind = 1.95, dict(eR=(-.9, -.2, -.3), eL=(.9, -.2, -.3))
    clip('attack1', T, [
        (0, {}),
        (.08, dict(hips_pos=(-.05, -.02, -.22), hips=(12, -16, -2), spine=(11, -8, 0), chest=(12, -12, -2), head=(-14, 26, 0), cp=(-.70, .06, .68), cd=(-.75, -.8, 0), upperarm_L=(38, 0, -26, 20), forearm_L=(40, 0, 0))),
        (.15, dict(hips_pos=(-.06, -.03, -.25), hips=(13, -22, -2), spine=(10, -12, 0), chest=(12, -18, -3), head=(-12, 38, 0), cp=(-.74, -.08, .80), cd=(-.80, -.7, 0), upperarm_L=(60, 0, -10, 10), forearm_L=(26, 0, 0), eR=(-.7, -.8, -.3))),
        (.24, dict(hips_pos=(-.01, -.06, -.12), hips=(3, -18, 2), spine=(0, -12, 3), chest=(-2, -20, 5), head=(-6, 42, -4), jaw=(8, 0, 0), cp=(-.94, -.20, 1.62), cd=(-.82, -.42, .30), cg=0, clavicle_R=(0, 0, 10), upperarm_L=(74, 0, 4, 2), forearm_L=(14, 0, 0), hand_L=(-14, 0, 0), eR=(-.5, -.8, -.6))),
        (.33, dict(hips_pos=(.03, -.09, -.05), hips=(-6, -18, 5), spine=(-7, -13, 5), chest=(-10, -20, 8), head=(4, 46, -8), jaw=(16, 0, 0), cp=(-.92, -.26, 2.16), cd=(-.72, -.36, .56), cg=0, clavicle_R=(0, 0, 18), clavicle_L=(0, 0, -6), upperarm_L=(80, 0, 8, -4), forearm_L=(10, 0, 0), hand_L=(-20, 0, 0), foot_L=(.08, .22, .02, 6, 8), eR=(-.6, -.7, -.5)), 'out'),
        (.41, dict(hips_pos=(.05, -.13, -.03), hips=(-8, -21, 6), spine=(-9, -14, 6), chest=(-13, -22, 9), head=(8, 50, -10), jaw=(26, 0, 0), cp=(-.90, -.34, 2.24), cd=(-.72, -.50, .48), cg=0, clavicle_R=(0, 0, 20), clavicle_L=(0, 0, -8), upperarm_L=(84, 0, 10, -6), forearm_L=(8, 0, 0), hand_L=(-24, 0, 0), foot_L=(.09, .34, .16, 12, 6), foot_R=(-.09, -.16, 0, -6, 24), eR=(-.6, -.7, -.5))),
        (.438, dict(hips_pos=(.0, .10, -.12), hips=(10, -4, 1), spine=(2, -3, 0), chest=(2, -4, 0), head=(-6, 10, 0), jaw=(20, 0, 0), cp=(-.16, .84, 2.12), cd=(-.10, .22, 1), cg=0, two=.8, foot_L=(.10, .50, .04, 6, 6), foot_R=(-.10, -.18, 0, -16, 24), upperarm_L=(110, 0, -10, 20), forearm_L=(20, 0, 0), **wind), 'in'),
        (.4615, dict(hips_pos=(.0, .22, -.30), hips=(28, 0, 0), spine=(19, 0, 0), chest=(20, 0, 0), head=(-26, 0, 0), jaw=(6, 0, 0), cp=(0, 1.30, .86), cd=(0, 1, -.5), cg=1, two=1, foot_L=(.10, .52, 0, 0, 6), foot_R=(-.10, -.20, 0, -26, 24), **wind), 'linear'),
        (.485, dict(hips_pos=(.0, .26, -.39), hips=(34, 0, 0), spine=(23, 0, 0), chest=(25, 0, 0), head=(-24, 0, 0), cp=(0, 1.32, .62), cd=(0, 1, -.4), cg=1, two=1, clavicle_L=(0, 0, -10), clavicle_R=(0, 0, -10), foot_L=(.10, .52, 0, 0, 6), foot_R=(-.10, -.20, 0, -30, 24), **wind), 'out'),
        (.525, dict(hips_pos=(.0, .23, -.31), hips=(28, 0, 0), spine=(18, 0, 0), chest=(17, 0, 0), head=(-34, 0, 0), cp=(0, 1.26, .84), cd=(0, 1, -.30), cg=0, two=1, foot_L=(.10, .52, 0, 0, 6), foot_R=(-.10, -.20, 0, -24, 24), **wind), 'out'),
        (.575, dict(hips_pos=(.0, .24, -.36), hips=(31, 0, 0), spine=(21, 0, 0), chest=(23, 0, 0), head=(-28, 0, 0), cp=(0, 1.28, .66), cd=(0, 1, -.4), cg=1, two=1, foot_L=(.10, .52, 0, 0, 6), foot_R=(-.10, -.20, 0, -24, 24), **wind), 'in'),
        (.68, dict(hips_pos=(.02, .22, -.33), hips=(28, 2, 1), spine=(18, 0, 1), chest=(17, 2, 2), head=(-34, 4, 2), jaw=(12, 0, 0), cp=(-.01, 1.24, .70), cd=(0, 1, -.4), cg=1, two=1, foot_L=(.10, .52, 0, 0, 6), foot_R=(-.10, -.20, 0, -20, 24), **wind)),
        (.79, dict(hips_pos=(-.02, .06, -.22), hips=(14, -10, 0), spine=(9, -5, 0), chest=(8, -10, 0), head=(-20, 14, 0), cp=(-.46, .70, .80), cd=(-.42, .9, 0), cg=1, two=.25, foot_L=(.09, .42, 0, 0, 8), foot_R=(-.09, -.16, 0, -6, 24), upperarm_L=(40, 0, -30, 20), forearm_L=(44, 0, 0))),
        (.90, dict(hips_pos=(-.03, .0, -.15), hips=(9, -6, 0), spine=(9, -2, 0), chest=(10, -4, 0), head=(-18, 8, 0), cp=(-.80, .24, .78), cd=(-1, -.12, 0), cg=1, foot_L=(.08, .22, .07, 4, 9)))],
        overlap=.012, events=attack_events(.9, .15, .9, ev('sfx_cue', .02, id='enemy.hauler.windup', socket=HEAD), ev('footstep', .435, socket=GROUND), ev('sfx_cue', .445, id='enemy.hauler.attack', socket=RIGHT),
                                           ev('vfx_spawn', .9 / T, id='slamcrack', socket=RIGHT), ev('vfx_spawn', .9 / T, id='impactring', socket=RIGHT), ev('footstep', .92, socket=GROUND)))

    # the wide sweep: wound up like a spring to his right, then round once with the whole body behind it
    T = 1.48
    clip('attack2', T, [
        (0, {}),
        (.12, dict(hips_pos=(-.07, -.03, -.20), hips=(9, -20, -2), spine=(9, -12, 0), chest=(10, -16, -2), head=(-14, 38, 0), cp=(-.80, -.22, .76), cd=(-.35, -1, 0), upperarm_L=(46, 0, -22, 30), forearm_L=(40, 0, 0))),
        (.27, dict(hips_pos=(-.12, -.06, -.27), hips=(11, -34, -3), spine=(9, -20, -2), chest=(9, -28, -4), head=(-12, 62, 0), jaw=(10, 0, 0), cp=(-.66, -.52, .80), cd=(.02, -1, 0), upperarm_L=(66, 0, -14, 42), forearm_L=(34, 0, 0), clavicle_L=(16, 0, 4), foot_R=(-.12, -.20, 0, 0, 34))),
        (.405, dict(hips_pos=(-.13, -.08, -.29), hips=(12, -38, -3), spine=(10, -23, -2), chest=(10, -33, -5), head=(-12, 70, 0), jaw=(20, 0, 0), cp=(-.60, -.60, .82), cd=(.12, -1, 0), upperarm_L=(70, 0, -12, 46), forearm_L=(30, 0, 0), clavicle_L=(18, 0, 5), foot_R=(-.12, -.20, 0, 0, 34), foot_L=(.09, .20, .03, 6, 4))),
        (.443, dict(hips_pos=(-.06, -.02, -.25), hips=(14, -20, -1), spine=(10, -14, 0), chest=(10, -22, 0), head=(-14, 46, 0), jaw=(22, 0, 0), cp=(-.92, -.20, .84), cd=(-1, -.55, -.32), cg=.3, upperarm_L=(40, 0, -10, 10), forearm_L=(30, 0, 0), foot_R=(-.12, -.20, 0, -8, 34), foot_L=(.10, .30, 0, 0, 4)), 'in'),
        (.473, dict(hips_pos=(.0, .05, -.24), hips=(15, -2, 0), spine=(10, -2, 0), chest=(10, -4, 0), head=(-16, 14, 0), jaw=(20, 0, 0), cp=(-.88, .52, .82), cd=(-1, .45, -.28), cg=0, upperarm_L=(0, 0, -2, -10), forearm_L=(26, 0, 0), foot_R=(-.12, -.20, 0, -18, 30), foot_L=(.10, .32, 0, 0, 6)), 'linear'),
        (.500, dict(hips_pos=(.04, .09, -.24), hips=(15, 14, 1), spine=(10, 10, 0), chest=(10, 14, 0), head=(-16, -12, 0), jaw=(16, 0, 0), cp=(-.20, 1.05, .84), cd=(.05, 1, -.26), cg=0, upperarm_L=(-24, 0, 4, -20), forearm_L=(24, 0, 0), foot_R=(-.12, -.20, 0, -26, 20), foot_L=(.10, .32, 0, 0, 10)), 'linear'),
        (.527, dict(hips_pos=(.06, .09, -.24), hips=(14, 28, 2), spine=(9, 17, 0), chest=(9, 26, 0), head=(-14, -26, 0), cp=(.44, .84, .88), cd=(1, .40, -.22), cg=0, upperarm_L=(-34, 0, 6, -24), forearm_L=(22, 0, 0), foot_R=(-.12, -.16, .02, -34, 10), foot_L=(.10, .32, 0, 0, 14)), 'linear'),
        (.575, dict(hips_pos=(.09, .06, -.22), hips=(11, 40, 3), spine=(8, 22, 0), chest=(8, 34, 2), head=(-12, -34, 0), cp=(.62, .42, .96), cd=(.80, -.75, -.18), cg=0, upperarm_L=(-38, 0, 4, -20), forearm_L=(26, 0, 0), foot_R=(-.05, .10, .06, -30, 4), foot_L=(.10, .32, 0, 0, 20)), 'out'),
        (.64, dict(hips_pos=(.10, .07, -.27), hips=(13, 42, 4), spine=(10, 22, 1), chest=(14, 33, 4), head=(-18, -36, 0), cp=(.60, .40, .84), cd=(.62, -.9, 0), cg=1, upperarm_L=(-30, 0, -6, -10), forearm_L=(30, 0, 0), foot_R=(-.02, .26, 0, 0, 8), foot_L=(.10, .32, 0, 0, 20)), 'in'),
        (.76, dict(hips_pos=(.05, .10, -.21), hips=(12, 26, 2), spine=(9, 14, 0), chest=(10, 18, 2), head=(-18, -20, 0), jaw=(10, 0, 0), cp=(.36, .84, .80), cd=(1, .62, 0), cg=1, foot_R=(-.04, .22, 0, 0, 12), foot_L=(.09, .26, 0, 0, 16))),
        (.88, dict(hips_pos=(-.02, .06, -.17), hips=(9, 4, 0), spine=(8, 0, 0), chest=(9, -2, 0), head=(-15, 2, 0), cp=(-.42, .74, .78), cd=(-.55, .9, 0), cg=1, foot_R=(-.06, .04, .06, 0, 18), foot_L=(.08, .18, 0, 0, 12))),
        (.95, dict(hips_pos=(-.02, .02, -.14), hips=(7, 0, 0), cp=(-.80, .22, .77), cd=(-1, -.12, 0), cg=1))],
        overlap=.010, events=attack_events(.7, .08, .7, ev('sfx_cue', .02, id='enemy.hauler.windup', socket=HEAD), ev('sfx_cue', .44, id='enemy.hauler.sweep', socket=RIGHT), ev('vfx_spawn', .7 / T, id='hitspark', socket=RIGHT),
                                           ev('footstep', .44, socket=GROUND), ev('footstep', .64, socket=GROUND), ev('footstep', .92, socket=GROUND)))

    # the charge: a roar, a scrape of the foot, then the borrowed shoulder first. The middle holds two equal strides of nine frames (27..45)
    T = 2.6
    run = dict(stride=2.7, lift=.24, duty=.36, width=1.0, heel=52, toe=14)
    lead = dict(chest=(18, -20, 7), neck=(-10, 6, 0), head=(-42, 40, -6), clavicle_L=(24, 0, 10), upperarm_L=(58, 0, -26, 52), forearm_L=(92, 0, 0), hand_L=(20, 0, 0), fing=50, jaw=(18, 0, 0))
    # the coil: folded over the front knee with the long arm on the ground, so that the load is the highest thing on him
    low = dict(neck=(-18, 4, 0), head=(-46, 30, -4), jaw=(12, 0, 0), clavicle_L=(14, 0, -10), upperarm_L=(66, 0, -22, 14), forearm_L=(14, 0, 0), hand_L=(-20, 0, 0), fing=24, reach_L=(.46, .98, .33), reach_w_L=.9, eR=(-.6, -.9, .3))
    keys = [
        (0, {}),
        (.07, dict(hips_pos=(0, .0, -.22), hips=(12, -8, 0), spine=(12, 0, 0), chest=(14, -4, 0), head=(-10, 6, 0), upperarm_L=(20, 0, -20), cp=(-.80, .02, .72))),
        (.14, dict(hips_pos=(0, -.10, -.03), hips=(-6, -8, 0), spine=(-8, 0, 0), chest=(-16, -4, 0), head=(14, 6, 0), jaw=(28, 0, 0), upperarm_L=(-10, 0, 8, -30), forearm_L=(36, 0, 0), clavicle_L=(-6, 0, 14), clavicle_R=(-6, 0, 12), cp=(-.98, .06, 1.18), cd=(-.6, -.5, .35), cg=0, eR=(-.6, -.6, -.6), fing=-6), 'out'),
        (.185, dict(hips_pos=(0, -.10, -.04), hips=(-7, -8, 0), spine=(-9, 0, 0), chest=(-18, -4, 2), head=(16, 0, 6), jaw=(32, 0, 0), upperarm_L=(-12, 0, 10, -32), forearm_L=(34, 0, 0), clavicle_L=(-6, 0, 14), clavicle_R=(-6, 0, 12), cp=(-1.0, .06, 1.20), cd=(-.6, -.5, .42), cg=0, eR=(-.6, -.6, -.6), fing=-6)),
        (.215, dict(hips_pos=(-.02, -.06, -.28), hips=(22, -16, 0), spine=(15, -4, 0), chest=(14, -10, 3), head=(-30, 24, 0), jaw=(10, 0, 0), upperarm_L=(56, 0, -20, 16), forearm_L=(24, 0, 0), reach_L=(.46, .90, .50), reach_w_L=.5, cp=(-.84, -.20, .74), cd=(-.35, -1, 0), cg=1, foot_R=(-.08, -.10, .12, -10, 20)), 'in'),
        (.25, {**low, **dict(hips_pos=(-.01, -.12, -.40), hips=(28, -20, 0), spine=(15, -7, 0), chest=(8, -14, 4), cp=(-.80, -.34, .72), cd=(-.28, -1, 0), foot_R=(-.08, -.34, .03, -12, 22), foot_L=(.08, .30, 0, 0, 10))}),
        (.29, {**low, **dict(hips_pos=(.0, -.19, -.48), hips=(33, -23, 0), spine=(17, -8, 0), chest=(6, -16, 5), cp=(-.74, -.50, .74), cd=(-.22, -1, 0), foot_R=(-.08, -.50, 0, -30, 22), foot_L=(.08, .30, 0, 0, 10))}),
        (.335, {**low, **dict(hips_pos=(.0, -.23, -.52), hips=(35, -25, 0), spine=(18, -9, 0), chest=(5, -18, 5), cp=(-.72, -.56, .78), cd=(-.22, -1, 0), foot_R=(-.08, -.50, 0, -38, 22), foot_L=(.08, .30, 0, 0, 10))})]
    for f in range(27, 44):
        ph = (f - 27) / 9.0
        o = {}
        for s in ('_L', '_R'):
            fw, lift, pitch, _ = A._gait(None, run, s, ph % 1.0)
            o['foot' + s] = (0, fw + .06, lift, pitch, 6)
        c, c2 = 2 * math.pi * ph, 4 * math.pi * ph
        o |= dict(hips_pos=(.03 * math.sin(c), .10, -.17 - .075 * math.sin(c2 + 1.2)), hips=(25 + 4 * math.sin(c2 + 1.2), -18 - 14 * math.cos(c), 4 * math.sin(c)), spine=(12, -3 + 6 * math.cos(c), 0),
                  chest=(11 + 5 * math.sin(c2 + .9), -14 + 12 * math.cos(c), 7), cp=(-.76 + .03 * math.sin(c), -.52 - .07 * math.cos(c), .84 + .05 * math.sin(c2)), cd=(-.16 - .16 * math.sin(c), -1, -.42 + .10 * math.sin(c2 + .5)), cg=.35)
        keys.append((f / 78, {**lead, **o}, 'linear' if f > 27 else 'in'))
    keys += [
        # the brake: both heels dig in far ahead of him, the trunk is thrown back over them and the clapper swings past
        (.577, {**lead, **dict(hips_pos=(0, .14, -.34), hips=(8, -28, 0), spine=(4, -8, 0), chest=(6, -24, 6), head=(-22, 46, -4), cp=(-.98, -.16, .98), cd=(-.86, -.60, -.2), cg=.1, foot_L=(.09, .66, .02, 18, 4), foot_R=(-.09, .10, .04, 6, 16))}, 'out'),
        (.603, dict(hips_pos=(0, .02, -.40), hips=(-16, -10, 0), spine=(-8, -2, 0), chest=(-12, -6, 0), head=(10, 14, 0), jaw=(24, 0, 0), cp=(-1.04, .34, 1.02), cd=(-1, .05, -.12), cg=0, foot_L=(.10, .66, 0, 16, 4), foot_R=(-.10, .24, 0, 12, 18), upperarm_L=(52, 0, 20, -20), forearm_L=(34, 0, 0), clavicle_L=(0, 0, 10)), 'out'),
        (.640, dict(hips_pos=(0, .14, -.36), hips=(4, -4, 0), spine=(3, 0, 0), chest=(2, 0, 0), head=(-6, 8, 0), jaw=(16, 0, 0), cp=(-.90, .74, .96), cd=(-1, .70, -.15), cg=0, foot_L=(.09, .60, 0, 8, 6), foot_R=(-.09, .06, 0, 0, 24), upperarm_L=(20, 0, 8, -14), forearm_L=(44, 0, 0))),
        (.68, dict(hips_pos=(.0, .22, -.36), hips=(26, 10, 0), spine=(18, 5, 0), chest=(22, 10, 0), head=(-30, -10, 0), cp=(-.42, 1.12, .74), cd=(-.18, 1, 0), cg=1, foot_L=(.09, .52, 0, 0, 8), foot_R=(-.09, -.12, 0, -14, 26), upperarm_L=(46, 0, -12), forearm_L=(54, 0, 0)), 'in'),
        (.72, dict(hips_pos=(.0, .21, -.31), hips=(23, 8, 0), spine=(15, 4, 0), chest=(16, 8, 0), head=(-32, -8, 0), jaw=(12, 0, 0), cp=(-.42, 1.10, .80), cd=(-.18, 1, 0), cg=1, foot_L=(.09, .52, 0, 0, 8), foot_R=(-.09, -.12, 0, -10, 26), upperarm_L=(44, 0, -16), forearm_L=(58, 0, 0))),
        (.82, dict(hips_pos=(.01, .19, -.33), hips=(23, 6, 1), spine=(16, 3, 0), chest=(18, 6, 2), head=(-34, -6, 0), jaw=(6, 0, 0), cp=(-.44, 1.06, .77), cd=(-.22, 1, 0), cg=1, foot_L=(.09, .52, 0, 0, 8), foot_R=(-.09, -.12, 0, -8, 26), upperarm_L=(45, 0, -17), forearm_L=(58, 0, 0))),
        (.92, dict(hips_pos=(-.02, .06, -.18), hips=(11, -4, 0), spine=(9, 0, 0), chest=(9, -4, 0), head=(-18, 4, 0), cp=(-.80, .40, .78), cd=(-1, .20, 0), cg=1, foot_L=(.08, .30, .06, 4, 9)))]
    clip('special1', T, keys, base={**STANCE, 'reach_L': (.42, .80, .50), 'reach_w_L': 0}, overlap=0, events=attack_events(.9, .6, 1.1, ev('sfx_cue', .02, id='enemy.hauler.windup', socket=HEAD), ev('footstep', .215, socket=GROUND), ev('sfx_cue', .335, id='enemy.hauler.voice', socket=HEAD),
                                                              *[ev('footstep', (27 + 4.5 * i) / 78, socket=GROUND) for i in range(4)], ev('vfx_spawn', 1.5 / T, id='impactring', socket=GROUND), ev('sfx_cue', 1.5 / T, id='enemy.hauler.attack', socket=LEFT),
                                                              ev('footstep', .60, socket=GROUND), ev('vfx_spawn', .68, id='hitspark', socket=RIGHT), ev('footstep', .94, socket=GROUND)))

    # nothing makes him flinch for long: the head snaps back, the load clatters
    clip('hit', .34, [
        (0, {}), (.24, dict(hips_pos=(.02, -.07, -.15), hips=(-1, 7, 2), spine=(-3, 5, 1), chest=(-7, 12, 4), neck=(-8, 6, 0), head=(-4, 22, 12), jaw=(18, 0, 0), upperarm_L=(4, 0, -16), forearm_L=(48, 0, 0), clavicle_L=(-4, 0, 8), cp=(-.82, .02, .80)), 'snap'),
        (.55, dict(hips_pos=(.01, -.03, -.16), hips=(7, 3, 1), spine=(9, 2, 0), chest=(12, 4, 1), head=(-20, 8, 4), jaw=(6, 0, 0)))], overlap=.012, events=[ev('sfx_cue', .02, id='enemy.hauler.voice', socket=HEAD)])

    # stunned: he hangs over the clapper and the load drags him in a slow circle
    base = {**STANCE, 'cp': (-.46, .56, .92), 'cd': (-.35, 1, 0), 'jaw': (18, 0, 0), 'hips': (8, 0, 0), 'spine': (7, 0, 0), 'chest': (10, 0, 0), 'neck': (8, 0, 0), 'head': (10, 0, 0), 'upperarm_L': (34, 0, -38), 'forearm_L': (12, 0, 0), 'hand_L': (4, 0, 0), 'fing': 22,
            'foot_L': (.10, .16, 0, 0, 16), 'foot_R': (-.09, -.12, 0, 0, 26)}
    clip('stun', 1.4, [
        (0, dict(hips_pos=(.07, .04, -.14), hips=(8, 3, 5), chest=(10, 3, 6), head=(12, 8, 12), upperarm_L=(34, 0, -34))),
        (.25, dict(hips_pos=(.0, .10, -.18), hips=(13, 0, 0), chest=(16, 0, 0), head=(20, 0, 0), upperarm_L=(42, 0, -38))),
        (.50, dict(hips_pos=(-.07, .04, -.14), hips=(8, -3, -5), chest=(10, -3, -6), head=(12, -8, -12), upperarm_L=(34, 0, -42))),
        (.75, dict(hips_pos=(.0, -.03, -.11), hips=(3, 0, 0), chest=(4, 0, 0), head=(4, 0, 0), upperarm_L=(26, 0, -38)))], base=base, loop=True, overlap=.10)

    # down on both knees, a moment of balance, then the load wins and buries him
    face = dict(leg_ik=0, hips=(80, 0, 5), spine=(5, 0, 2), chest=(4, 0, 2), neck=(-12, 0, 0), head=(-30, 38, 14), jaw=(16, 0, 0), hips_pos=(.02, -.18, -.74), thigh_L=(54, 0, 42), thigh_R=(46, 0, 28), shin_L=(98, 0, 0), shin_R=(100, 0, 0),
                clavicle_L=(10, 0, 0), upperarm_L=(100, 0, 52), forearm_L=(8, 0, 0, 70), hand_L=(-20, 0, 0), fing=14, cp=(-.95, 1.03, .11), cd=(.02, -1, 0), cg=1, eR=(-1, -.2, .2))
    clip('death', .9, [
        (0, {}),
        (.13, dict(hips_pos=(.02, -.06, -.12), hips=(-5, 4, 0), spine=(-7, 2, 0), chest=(-12, 5, 2), neck=(-8, 0, 0), head=(-10, 10, 10), jaw=(26, 0, 0), upperarm_L=(20, 0, -8), forearm_L=(56, 0, 0), clavicle_L=(0, 0, 10), clavicle_R=(0, 0, 8), cp=(-.82, .06, .86)), 'out'),
        (.32, dict(hips_pos=(.0, .10, -.52), hips=(6, 0, 0), spine=(12, 0, 0), chest=(18, 0, -2), head=(4, 0, -4), jaw=(10, 0, 0), upperarm_L=(12, 0, -34), forearm_L=(24, 0, 0), foot_L=(.08, -.36, .02, -62, 6), foot_R=(-.08, -.40, .02, -62, 8), cp=(-.82, .20, .46), cd=(-.4, -1, 0)), 'in'),
        (.42, dict(hips_pos=(.0, .11, -.54), hips=(8, 0, 1), spine=(6, 0, 1), chest=(6, 0, 1), head=(-14, 6, 4), jaw=(18, 0, 0), upperarm_L=(10, 0, -36), forearm_L=(20, 0, 0), foot_L=(.08, -.38, .02, -66, 6), foot_R=(-.08, -.42, .02, -66, 8), cp=(-.84, .22, .42), cd=(-.35, -1, 0))),
        (.66, face, 'in'),
        (.74, {**face, 'spine': (-3, 0, 2), 'chest': (-3, 0, 2), 'head': (-38, 38, 16), 'hips_pos': (.02, -.18, -.70)}, 'out'),
        (.84, {**face, 'chest': (6, 0, 3), 'head': (-28, 40, 14)}, 'in'), (1, face)],
        overlap=.006, post=lie_down, events=[ev('sfx_cue', .02, id='enemy.hauler.death', socket=HEAD), ev('footstep', .32, socket=GROUND), ev('footstep', .66, socket=GROUND), ev('vfx_spawn', .66, id='impactring', socket=GROUND)])

    # the load pulls him over backwards; he comes to rest on top of it like a tortoise
    back = dict(leg_ik=0, hips=(-74, 0, -14), spine=(-4, 0, -4), chest=(-6, 0, -4), neck=(-16, 0, 0), head=(-34, -18, -14), jaw=(26, 0, 0), hips_pos=(.05, .10, -.62), thigh_L=(60, 0, 24), thigh_R=(42, 0, 26), shin_L=(98, 0, 0), shin_R=(92, 0, 0),
                clavicle_L=(-8, 0, 0), upperarm_L=(-26, 0, -18), forearm_L=(34, 0, 0), hand_L=(0, 0, 0), fing=20, cp=(-.90, .34, .14), cd=(.10, -1, 0), cg=1, eR=(-1, 0, .5))
    clip('death2', .9, [
        (0, {}),
        (.12, dict(hips_pos=(.0, .02, -.20), hips=(12, -4, 0), spine=(12, 0, 0), chest=(18, -4, 0), head=(2, 0, -6), jaw=(14, 0, 0), upperarm_L=(30, 0, -30), forearm_L=(40, 0, 0)), 'out'),
        (.30, dict(hips_pos=(.0, -.16, -.16), hips=(-14, 0, -4), spine=(-12, 0, -2), chest=(-20, 0, -3), neck=(-10, 0, 0), head=(-14, 0, -6), jaw=(28, 0, 0), upperarm_L=(50, 0, 24), forearm_L=(24, 0, 0), clavicle_L=(0, 0, 14), clavicle_R=(0, 0, 12), foot_L=(.08, .14, .02, 16, 10), foot_R=(-.08, -.30, 0, -8, 24), cp=(-.98, .20, .98), cd=(-.8, -.6, -.3), cg=.5)),
        (.58, {**back, 'leg_ik': 0, 'thigh_L': (62, 0, 14), 'thigh_R': (48, 0, 12), 'shin_L': (40, 0, 0), 'shin_R': (50, 0, 0), 'upperarm_L': (30, 0, 40)}, 'in'),
        (.68, {**back, 'thigh_L': (52, 0, 16), 'thigh_R': (30, 0, 14), 'hips': (-69, 0, -16), 'upperarm_L': (0, 0, 34)}, 'out'),
        (.80, back, 'in'), (1, back)],
        overlap=.006, post=lie_back, events=[ev('sfx_cue', .02, id='enemy.hauler.death', socket=HEAD), ev('footstep', .3, socket=GROUND), ev('footstep', .58, socket=GROUND), ev('vfx_spawn', .58, id='impactring', socket=GROUND)])

    # out of the ground: the clapper first, driven down like an anchor, then he heaves the load up after it. The game lifts the body too (1.7 m), the clip adds the rest
    deep = -1.15
    clip('spawn', .9, [
        (0, dict(hips_pos=(0, 0, deep - .30), hips=(30, 0, 0), spine=(24, 0, 0), chest=(26, 0, 0), head=(10, 0, 0), foot_L=(.07, .12, deep, 0, 10), foot_R=(-.07, -.14, deep, 0, 22), cp=(-.42, .52, deep + 1.35), cd=(-.10, .2, 1), upperarm_L=(70, 0, -10), forearm_L=(60, 0, 0), eR=(-1, -.2, 0))),
        (.30, dict(hips_pos=(0, 0, deep * .42 - .32), hips=(28, 0, 0), spine=(22, 0, 0), chest=(22, 0, 0), head=(4, 0, 0), foot_L=(.07, .12, deep * .42, 0, 10), foot_R=(-.07, -.14, deep * .42, 0, 22), cp=(-.46, .60, deep * .42 + 1.75), cd=(-.05, .1, 1), upperarm_L=(80, 0, -10), forearm_L=(40, 0, 0), eR=(-1, -.2, 0))),
        (.46, dict(hips_pos=(0, .06, -.42), hips=(30, 4, 0), spine=(22, 0, 0), chest=(24, 6, 0), head=(-14, 0, 0), foot_L=(.07, .12, -.10, 0, 10), foot_R=(-.07, -.14, -.10, 0, 22), cp=(-.44, .98, .78), cd=(-.15, 1, -.45), upperarm_L=(64, 0, -16), forearm_L=(30, 0, 0)), 'in'),
        (.58, dict(hips_pos=(0, .08, -.36), hips=(28, 3, 0), spine=(20, 0, 0), chest=(20, 4, 0), head=(-26, 0, 0), cp=(-.44, .96, .76), cd=(-.15, 1, -.43), upperarm_L=(48, 0, -20), forearm_L=(34, 0, 0))),
        (.76, dict(hips_pos=(0, -.04, -.05), hips=(-1, 0, 0), spine=(-4, 0, 0), chest=(-9, 0, 0), head=(6, 0, 0), jaw=(26, 0, 0), upperarm_L=(-4, 0, -4), forearm_L=(36, 0, 0), clavicle_L=(0, 0, 12), clavicle_R=(0, 0, 10), cp=(-.74, .44, .80), cd=(-.9, .45, -.43)), 'out'),
        (.90, dict(hips_pos=(0, .01, -.17), hips=(9, 0, 0), spine=(10, 0, 0), chest=(12, 0, 0), head=(-18, 0, 0), jaw=(4, 0, 0), cp=(-.82, .10, .74), cd=(-1, -.45, -.43)), 'in')],
        springs={k: {**v, 'floor': -9, 'inertia': v['inertia'] * .2, 'collide': 0} for k, v in SOFT.items()},
        events=[ev('sfx_cue', .02, id='enemy.emerge', socket=GROUND), ev('vfx_spawn', .08, id='gravespawn', socket=GROUND), ev('footstep', .46, socket=GROUND), ev('sfx_cue', .70, id='enemy.hauler.voice', socket=HEAD), ev('footstep', .90, socket=GROUND)])
    return out


# --- deaths lie on the floor -----------------------------------------------------------------------------------------
def lineage(Rg, b):
    out = []
    while Rg.t[b]['parent']:
        b = Rg.t[b]['parent']
        out.append(b)
    return out


def shift(P, d):
    for b in P:
        if b != 'root':
            P[b].translation += d


def ground_body(Rg, frames, parts, t0, t1, sink):
    """The named parts lie exactly on the floor from t1 on, and never sink deeper than `sink` before."""
    N = len(frames) - 1
    for f, P in enumerate(frames):
        z = SKIN.low(P, parts)
        k = float(sm(t0, t1, f / N))
        dz = max(-sink - z, 0) if z < -sink else (-sink - z) * k
        shift(P, Vector((0, 0, dz)))


def recentre(Rg, frames, t0, t1, reach=1.22):
    """Everything lies inside `reach` metres of the spot where he was killed."""
    q = SKIN.verts(frames[-1])[:, :2]
    c = np.zeros(2)
    for _ in range(600):
        e = q - c
        r = np.linalg.norm(e, axis=1)
        if r.max() < reach:
            break
        c += e[r.argmax()] * .01
    for f, P in enumerate(frames):
        shift(P, Vector((-c[0], -c[1], 0)) * float(sm(t0, t1, f / (len(frames) - 1))))


def settle(Rg, frames, b, t0, t1, skip=('clapper', 'tail_1', 'tail_2'), most=75):
    """Limb b sinks about its joint until it, or what hangs on it, touches the floor; a limb under the floor comes up."""
    kids = [k for k in Rg.order if k not in skip and (k == b or b in lineage(Rg, k))]
    own = np.nonzero(sum(SKIN.w[k] for k in kids if k in SKIN.w) > .6)[0]
    P = frames[-1]
    o = P[b].translation.copy()
    d = sum((P[k].translation for k in kids), Vector()) / len(kids) - o if len(kids) > 1 else P[b].to_3x3() @ Vector((0, 1, 0))
    ax = Vector((d.x, d.y, 0)).cross(UPV)
    if ax.length < .02 or not len(own):
        return
    ax.normalize()
    v = SKIN.verts(P)[own] - np.array(o)
    low = lambda a: float((v @ np.array(Quaternion(ax, math.radians(a)).to_matrix()).T)[:, 2].min()) + o.z
    if low(0) > .003:
        a = next((-x for x in np.arange(0, most, .5) if low(-x) <= .003), -most * .8)      # too high to touch it: the limb hangs
    else:
        a = next((x for x in np.arange(0, most, .5) if low(x) >= -.012), 0)
    for f, P in enumerate(frames):
        k = float(sm(t0, t1, f / (len(frames) - 1)))
        if k <= 0:
            continue
        o = P[b].translation.copy()
        M = Matrix.Translation(o) @ Quaternion(ax, math.radians(a * k)).to_matrix().to_4x4() @ Matrix.Translation(-o)
        for c in kids + [c for c in skip if b in lineage(Rg, c)]:
            P[c] = M @ P[c]


def slump(Rg, frames, deg, t0, t1):
    """The load slides off the shoulders toward the hips and stays there."""
    kids = {b: [k for k in Rg.order if k == b or b in lineage(Rg, k)] for b in ('load_1', 'load_2')}
    N = len(frames) - 1
    for f, P in enumerate(frames):
        k = float(sm(t0, t1, f / N))
        if k <= 0:
            continue
        h = P['hips'].translation - P['chest'].translation
        ax = UPV.cross(Vector((h.x, h.y, 0)).normalized())
        for b, d in zip(('load_1', 'load_2'), deg):
            o = P[b].translation.copy()
            M = Matrix.Translation(o) @ Quaternion(ax, math.radians(d * k)).to_matrix().to_4x4() @ Matrix.Translation(-o)
            for c in kids[b]:
                P[c] = M @ P[c]


def roll_off(Rg, frames, deg, t0, t1, side=1):
    """The straps tear and the load rolls off his back to one side (+1 = his left) until it lies next to him on the floor."""
    kids = [k for k in Rg.order if k == 'load_1' or 'load_1' in lineage(Rg, k)]
    pack = ('bones1', 'bones2', 'core', 'net')
    N = len(frames) - 1
    for f, P in enumerate(frames):
        s = min(max((f / N - t0) / (t1 - t0), 0), 1)
        if s <= 0:
            continue
        a = P['chest'].translation - P['hips'].translation
        a = Vector((a.x, a.y, 0)).normalized() * side
        o = (P['chest'].translation + P['hips'].translation) / 2
        turn_about(P, kids, o, Quaternion(a, math.radians(deg) * (1.12 * s ** 1.5 if s < .8 else .8016 + (s - .8) * .992)))
        z = SKIN.low(P, pack)
        for b in kids:                                                  # falls to the floor by itself once it is past his flank
            P[b].translation.z -= (z - .0) * float(sm(.35, .9, s)) if z > 0 else z


def burst(Rg, frames, t0, t1, flat, wide=1.10, align=1.0):
    """The net bursts and the heap settles: crushed along the axis of its own that looks up at the end (so a plain bone scale is enough)."""
    kids = [k for k in Rg.order if k == 'load_1' or 'load_1' in lineage(Rg, k)]
    rel = Rg.rest['load_1'].inverted() @ Rg.rest['load_2']
    E = frames[-1]['load_1'].to_3x3().normalized()
    ax = max(range(3), key=lambda i: abs(E.col[i].z))
    d = E.col[ax] if E.col[ax].z > 0 else -E.col[ax]
    fix = Quaternion().slerp(d.rotation_difference(UPV), align)
    N = len(frames) - 1
    for f, P in enumerate(frames):
        k = float(sm(t0, t1, f / N))
        if k <= 0:
            continue
        turn_about(P, kids, P['load_1'].translation.copy(), Quaternion().slerp(fix, k))
        a, b = P['load_1'].copy(), P['load_2'].copy()
        r = (a.inverted() @ b).to_quaternion().slerp(rel.to_quaternion(), k)      # both halves become one heap
        b = a @ Matrix.LocRotScale(rel.translation, r, None)
        turn = b @ P['load_2'].inverted()
        P2 = {c: turn @ P[c] if c != 'load_1' and (c == 'load_2' or 'load_2' in lineage(Rg, c)) else P[c] for c in kids}
        s = [1 + (wide - 1) * k] * 3
        s[ax] = 1 + (flat - 1) * k
        M = a @ Matrix.Diagonal((*s, 1)) @ a.inverted()
        for c in kids:
            P[c] = M @ P2[c]


def to_floor(Rg, frames, t0):
    """The torn-off load lies on the floor from t0 on."""
    kids = [k for k in Rg.order if k == 'load_1' or 'load_1' in lineage(Rg, k)]
    for f, P in enumerate(frames):
        z = SKIN.low(P, ('bones1', 'bones2', 'core', 'net'))
        k = float(sm(t0 - .12, t0, f / (len(frames) - 1)))
        for b in kids:
            P[b].translation.z -= z * k if z > 0 else z


def unsink(Rg, frames, bones, deep=.02):
    """No limb dips through the floor on its way: it is bent up about its joint just far enough."""
    n = len(frames)
    for b in bones:
        kids = [k for k in Rg.order if k == b or b in lineage(Rg, k)]
        kids = [k for k in kids if not k.startswith(('clapper', 'tail', 'load', 'bell'))]
        own = np.nonzero(sum(SKIN.w[k] for k in kids if k in SKIN.w) > .6)[0]
        need, axes = np.zeros(n), []
        for f, P in enumerate(frames):
            o = P[b].translation.copy()
            v = SKIN.verts(P)[own]
            i = int(v[:, 2].argmin())
            d = Vector(v[i]) - o
            ax = Vector((d.x, d.y, 0)).cross(UPV)
            axes.append(ax.normalized() if ax.length > .03 else None)
            if v[i, 2] < -deep and axes[-1]:
                w = v - np.array(o)
                need[f] = next((x for x in np.arange(0, 70, 2.0) if float((w @ np.array(Quaternion(axes[-1], math.radians(x)).to_matrix()).T)[:, 2].min()) + o.z >= -deep), 0)
        if need.max() <= 0:
            continue
        pad = np.r_[need[:1], need, need[-1:]]
        need = np.maximum(need, (pad[:-2] + pad[2:]) / 2 * .8)
        for f, P in enumerate(frames):
            if need[f] > 0 and axes[f]:
                turn_about(P, kids, P[b].translation.copy(), Quaternion(axes[f], math.radians(float(need[f]))))


def drop_clapper(Rg, frames, t0, t1):
    """The clapper lies on the floor next to the open hand: ball and tail touch it."""
    P = frames[-1]
    at = P['clapper'].translation
    d = P['clapper'].to_3x3() @ Vector((0, 1, 0))
    h = Vector((d.x, d.y, 0)).normalized()
    a = math.asin((BALL_R - .03) / BALL)
    want = h * math.cos(a) + UPV * math.sin(a)
    q1 = d.rotation_difference(want)
    for P, f in zip(frames, range(len(frames))):
        k = float(sm(t0, t1, f / (len(frames) - 1)))
        if k <= 0:
            continue
        o = P['clapper'].translation.copy()
        M = (Quaternion().slerp(q1, k).to_matrix() @ P['clapper'].to_3x3()).to_4x4()
        M.translation = Vector((o.x, o.y, o.z * (1 - k) + min(o.z, .035) * k))
        P['clapper'] = M
        M.translation.z += max(-.02 - SKIN.low(P, ('clapper',)), 0)


def lie_down(Rg, clip, frames):
    ground_body(Rg, frames, ('trunk', 'legL', 'legR', 'leg_L', 'leg_R'), .45, .66, .02)
    for b in ('thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'hand_R', 'head'):
        settle(Rg, frames, b, .46, .70)
    unsink(Rg, frames, ('thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'upperarm_L', 'forearm_L', 'hand_L'))
    roll_off(Rg, frames, 78, .46, .72)
    burst(Rg, frames, .60, .80, .60)
    to_floor(Rg, frames, .72)
    drop_clapper(Rg, frames, .40, .66)
    recentre(Rg, frames, .20, .66)


def lie_back(Rg, clip, frames):
    burst(Rg, frames, .44, .70, .50, 1.12, .6)                           # he falls on his own load and crushes it
    ground_body(Rg, frames, ('trunk', 'bones1', 'bones2', 'core', 'net'), .34, .58, .05)
    for b in ('upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'hand_R', 'thigh_R', 'shin_R', 'shin_L'):
        settle(Rg, frames, b, .46, .74)
    unsink(Rg, frames, ('upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R'))
    drop_clapper(Rg, frames, .34, .64)
    recentre(Rg, frames, .15, .58)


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

    def low(self, P, parts):
        return float(self.verts(P)[np.isin(self.part, [self.names.index(n) for n in parts if n in self.names]), 2].min())


def write(arm, clip, frames):
    """A.write that also keeps the place of the clapper when it leaves the fist, the load when it tears off, and the size of what is crushed."""
    Rg = A.Rig(arm)
    A.write(arm, clip, frames)
    act = bpy.data.actions[clip.name]
    bag = act.layers[0].strips[0].channelbag(act.slots[0])
    n = len(frames)
    t = np.arange(n, dtype=np.float32)
    ch = []
    for b, up in (('clapper', 'hand_R'), ('load_1', 'chest')):
        L = np.array([(Rg.rest[b].inverted() @ Rg.rest[up] @ P[up].inverted() @ P[b]).translation for P in frames])
        ch += [(b, 'location', i, L[:, i]) for i in range(3)] if np.abs(L).max() > 2e-4 else []
    for b in ('apron_2', 'rag_2', 'load_1'):
        k = np.array([P[b].to_scale() for P in frames])
        ch += [(b, 'scale', i, k[:, i]) for i in range(3)] if np.abs(k - 1).max() > 1e-3 else []
    for b, path, i, val in ch:
        fc = bag.fcurves.new(f'pose.bones["{b}"].{path}', index=i)
        fc.keyframe_points.add(n)
        fc.keyframe_points.foreach_set('co', np.column_stack([t, val]).astype(np.float32).ravel())
        fc.keyframe_points.foreach_set('interpolation', np.full(n, 1, np.int32))
        fc.update()


def write_checked(arm, lo, cl):
    sk, Rg = SKIN, A.Rig(arm)
    ball = np.nonzero((sk.part == sk.names.index('clapper')) & (sk.p[:, 1] < -.9))[0]
    E = mg.util.edges(lo)
    for c in cl:
        fr = A.solve(Rg, c)
        if c.name != 'spawn':
            lift_cloth(Rg, c, fr)
        q = [sk.verts(P) for P in fr]
        z = np.array([v[:, 2].min() for v in q])
        if c.name in ('death', 'death2'):
            v = q[-1]
            far = np.linalg.norm(v[:, :2], axis=1)
            mg.log(c.name, 'beyond 1.15 m:', {n: [round(float(x), 2) for x in v[i][np.argmax(far[i])] * (1, -1, 1)] for n, i in ((n, np.nonzero(sk.part == k)[0]) for k, n in enumerate(sk.names)) if far[i].max() > 1.15})
            mg.log(c.name, 'rests: top', round(float(v[:, 2].max()), 2), 'reach', round(float(far.max()), 2), sk.names[sk.part[int(far.argmax())]], 'low', {n: round(float(v[sk.part == i, 2].min()), 2) for i, n in enumerate(sk.names) if v[sk.part == i, 2].min() < -.02 or n in ('trunk', 'clapper')},
                   'high', {n: round(float(v[sk.part == i, 2].min()), 2) for i, n in enumerate(sk.names) if v[sk.part == i, 2].min() > .12 and n in ('arm_L', 'arm_R', 'hand_L', 'hand_R', 'leg_L', 'leg_R', 'head')})
        elif c.name != 'spawn':
            k = int(z.argmin())
            mg.log(f'{c.name}: lowest point {z.min():.3f} ({sk.names[sk.part[int(q[k][:, 2].argmin())]]} at {k / (len(fr) - 1):.2f}) .. {z.max():.3f}')
        if c.name in ('attack1', 'attack2'):
            i = [e['t'] for e in c.events if e['type'] == 'hit_start'][0] * (len(fr) - 1)
            for k in range(int(i) - 2, int(i) + 4):
                m = q[k][ball].mean(0)
                mg.log(f'  {c.name} frame {k} (hit {i:.1f}): ball at side {m[0]:.2f} forward {-m[1]:.2f} up {m[2]:.2f}')
        L0 = np.linalg.norm(sk.p[E[:, 0], :3] - sk.p[E[:, 1], :3], axis=1)
        D = np.stack([np.linalg.norm(v[E[:, 0]] - v[E[:, 1]], axis=1) - L0 for v in q])
        k, i = np.unravel_index(D.argmax(), D.shape)
        mg.log(f'{c.name}: longest pull {D[k, i]:.2f} on {L0[i]:.2f} ({sk.names[sk.part[E[i, 0]]]} at {k / (len(fr) - 1):.2f}), lowest {z.min():.2f}, top at the end {q[-1][:, 2].max():.2f}')
        if c.gait:
            foot_report(sk, c, q)
        write(arm, c, fr)
    A.rest(arm)
    return cl


def foot_report(sk, c, q):
    """Planted feet of a gait: speed of the sole against the ground that passes under it."""
    v, out = c.stride / c.duration, []
    for s in 'LR':
        i = np.nonzero((sk.part == sk.names.index('leg_' + s)) & (sk.p[:, 2] < .03))[0]
        a = np.array([x[i] for x in q])
        on = (a[1:, :, 2] < .025) & (a[:-1, :, 2] < .025)
        slip = np.linalg.norm((np.diff(a, axis=0) * 30 - (0, v, 0))[..., :2], axis=2)
        out.append(f"{s}: down {int(on.any(1).sum())}/{len(q) - 1} frames, slip mean {slip[on].mean() if on.any() else 9:.2f}")
    mg.log(f'{c.name}: ground {v:.2f} m/s;', '; '.join(out))


def follow(lo, parts, src, most=.10):
    """Give things that lie on the body (straps, chain, nails) the weights of the skin under them, so that they never sink in."""
    names = [m['name'] for m in json.loads(lo['mg_parts'])]
    part, p, vs = get_attr(lo, 'mg_part'), co(lo), lo.data.vertices
    base = np.nonzero(np.isin(part, [names.index(n) for n in src]))[0]
    kd = KDTree(len(base))
    for i in base:
        kd.insert(p[i], int(i))
    kd.balance()
    for i in np.nonzero(np.isin(part, [names.index(n) for n in parts if n in names]))[0]:
        acc = {}
        for _, j, d in kd.find_n(p[i], 5):
            for e in vs[j].groups:
                acc[e.group] = acc.get(e.group, 0) + e.weight / (d + .01)
        best = sorted(acc.items(), key=lambda x: -x[1])[:4]
        s = sum(w for _, w in best)
        for g in lo.vertex_groups:
            g.remove([int(i)])
        for g, w in best:
            lo.vertex_groups[g].add([int(i)], w / s, 'REPLACE')


def rig():
    global SKIN
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    R.bind(lo, arm)
    follow(lo, ('nails',), ('trunk', 'arm_L', 'arm_R'))
    follow(lo, ('straps', 'belt'), ('trunk',))
    t = R.table(arm)
    d = {m: unit(R.J(t, 'hand' + s, 1) - R.J(t, 'hand' + s)) for m, s in ((1, '_L'), (-1, '_R'))}
    R.sockets(arm, right=dict(loc=fist(t, -1), along=(0, -1, 0), edge=d[-1]), left=dict(loc=fist(t, 1), along=(0, -1, 0), edge=d[1]), head=HC + (0, 0, .10))
    SKIN = Skin(arm, lo)
    cl = write_checked(arm, lo, clips())
    OUT.mkdir(parents=True, exist_ok=True)
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=2.6, max_tris=13000, events_path=OUT / 'anim-events.json')
    mg.log('bones', len(arm.data.bones), 'triangles', n, 'height', round(float(co(lo)[:, 2].max()), 3), 'file', round((OUT / f'{ID}.glb').stat().st_size / 1e6, 2), 'MB')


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


def pose(arm, name, f):
    """Channels that a clip does not key must not keep the values of the clip before it."""
    for b in arm.pose.bones:
        b.matrix_basis.identity()
    V._pose(arm, name, f)


def four(snap, name, far=((25, -60), (180, 115)), near_=((15, -40), (180, 90))):
    """Game camera from four sides, and closer from four more."""
    rows = []
    for tag, pairs, step, at, pitch, view in (('far', far, 3.0, 1.05, V.PITCH, 3.3), ('near', near_, 2.3, 1.62, 32, 2.0)):
        row = []
        for j, yaws in enumerate(pairs):
            sc = V._scene(f'{tag}{j}', 800, 720)
            V._rig_lights(sc)
            V._ground(sc)
            for i, y in enumerate(yaws):
                V._put(sc, snap, (i - .5) * (1.95 if tag == 'near' else 2.1), y)
            V._camera(sc, (0, 0, at), pitch=pitch, ortho=view if tag == 'near' else 3.3)
            row.append(V._render(sc))
        rows.append(np.concatenate(row, 1))
    V._save(np.concatenate(rows, 0), WORK / name)


def sculpt():
    """The high mesh with its materials, in the rest pose."""
    bpy.ops.wm.open_mainfile(filepath=str(WORK / 'high.blend'))
    obs = [p['high'] for p in mg.Parts.load()]
    for o in obs:
        set_attr(o, 'mg_pos', co(o))
        set_attr(o, 'mg_ao', np.ones(len(o.data.vertices)))
    on_cpu(8)
    four([(o.data, o.matrix_world.copy()) for o in obs], 'sculpt.png')


PHASES = dict(attack1=[0, .08, .15, .24, .33, .41, .438, .466, .485, .525, .575, .68, .79, .90, 1], attack2=[0, .12, .27, .405, .443, .473, .500, .527, .575, .64, .70, .76, .88, .95, 1], hit=[.12, .24, .4, .55, .8], death=[.13, .22, .32, .42, .50, .58, .66, .74, .84, 1],
              death2=[.12, .20, .30, .38, .45, .52, .58, .68, .80, 1], spawn=[0, .15, .30, .38, .46, .58, .66, .76, .90, 1], run=[i / 10 for i in range(10)], walk=[i / 10 for i in range(10)], stun=[i / 5 for i in range(5)], idle=[0, .22, .46, .56, .62],
              special1=[.07, .14, .185, .215, .25, .29, .335, .346, .372, .404, .435, .60, .635, .68, .82])


def poses(cell=(320, 320), view=4.6, cols=5):
    """Strips at the scale and pitch of the game, five phases to a row; arguments: clip names and yaw=..."""
    args = mg.util.args()
    want = [a for a in args if a in PHASES] or list(PHASES)
    yaw = float(next((a[4:] for a in args if a.startswith('yaw=')), 35))
    on_cpu(5)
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
            pose(arm, c, f)
            x = (i - (cols - 1) / 2) * view * w / h
            V._put(sc, V._snap(ms), x, yaw)
            V._label(sc, f'{c} {f:g}', Vector((x - view * .42, 0, 1.0)) + Vector((0, math.sin(p), math.cos(p))) * view * .42 + Vector((0, -math.cos(p), math.sin(p))) * 5, view * .05, V.PITCH)
        V._camera(sc, (0, 0, 1.0), ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / f'strip_{"_".join(want[:4])}{"" if yaw == 35 else f"_{yaw:g}"}.png')


def look():
    """`-- look clip 0.4` shows another pose than the stance."""
    a = mg.util.args()
    i = a.index('look')
    name, f = (a[i + 1], float(a[i + 2])) if len(a) > i + 2 else ('idle', 0)
    on_cpu(12)
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    pose(arm, name, f)
    four(V._snap(ms), f'look{"" if name == "idle" and not f else "_" + name}.png')


def preview():
    on_cpu()
    V.sheet(OUT / f'{ID}.glb', WORK / 'sheet.png', clips=['idle'])


if __name__ == '__main__':
    REVIEW = {k: globals()[k] for k in ('preview', 'poses', 'look', 'sculpt') if k in globals()}
    asked = [REVIEW[a] for a in mg.util.args() if a in REVIEW]
    stages = {k: globals()[k] for k in ('high', 'bake', 'rig') if k in globals()}
    if not asked or any(a in stages for a in mg.util.args()):
        mg.run(stages, WORK)
    for fn in asked:                                                   # they read the finished files
        fn()
