"""Oathbound Soldier: an upright skeleton in rotten mail and a torn, parted surcoat. The lid of his own coffin is his shield, his oath is nailed to it;
nails are driven through the sallet; a spare spear and a broken shaft hang low across his back. He throws one and draws the next.

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/oathbound.py --"
$BL high ; $BL bake ; $BL rig                 # rebuilds the asset, one short job each
$BL look | $BL poses attack1 run [yaw=-60] | $BL preview | $BL sculpt     # pictures (on the CPU); sculpt shows the high mesh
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
from mg.util import co, get_attr, normals, set_attr, set_co, smoothstep as sm, unit  # noqa: E402

ID = 'oathbound'
WORK = mg.ROOT / 'artifacts/art/oathbound'
OUT = mg.ROOT / 'public/assets/characters/oathbound'
SQ = [(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)]
HC = np.array([0, -.052, 1.708])                                       # middle of the sallet
SK = np.array([0, -.072, 1.682])                                       # middle of the skull
# On his back, butt to tip. More than 45 degrees off the upright: steeper, the heads stand beside the helmet like ears.
SPARE = ((.50, .245, .73), (-.56, .225, 1.22))
STUMP = ((.35, .265, .80), (-.32, .255, 1.22))
QUIVER = np.array([-.07, .235, .993])


# --- skeleton --------------------------------------------------------------------------------------------------------
def bones():
    t = R.humanoid(1.80, arm_angle=45, hunch=9, arm_len=1.06, shoulder=.108, hip=.054)
    R.add_bone(t, 'jaw', 'head', SK + (0, .01, -.055), SK + (0, -.085, -.125))
    R.add_bone(t, 'spear', 'hand_R', fist(t, -1), fist(t, -1) + (0, -.4, 0))
    R.add_bone(t, 'shield', 'forearm_L', fist(t, 1), fist(t, 1) + (0, 0, .35))
    R.add_bone(t, 'quiver', 'chest', QUIVER, QUIVER + .30 * unit(np.array(SPARE[1]) - SPARE[0]))
    R.add_chain(t, 'surF', 'hips', [(.01, -.125, 1.02), (.015, -.19, .80), (.015, -.215, .60), (.015, -.225, .40)])
    R.add_chain(t, 'surB', 'hips', [(0, .145, 1.02), (0, .215, .78), (0, .255, .54), (0, .275, .30)])
    R.add_chain(t, 'surL', 'hips', [(.145, .01, 1.01), (.205, .02, .78), (.225, .03, .55)])
    R.add_chain(t, 'surR', 'hips', [(-.145, .01, 1.01), (-.205, .02, .80), (-.22, .03, .62)])
    R.add_chain(t, 'knell', 'hips', [(-.150, -.075, 1.02), (-.178, -.095, .87), (-.180, -.098, .75)])
    return t


def fist(t, m):
    """Middle of the closed fist: m +1 left, -1 right."""
    s = '_L' if m > 0 else '_R'
    d = unit(R.J(t, 'hand' + s, 1) - R.J(t, 'hand' + s))
    return R.J(t, 'hand' + s) + d * .098 + np.array([-m * .707, 0, -.707]) * .030


# --- helpers ---------------------------------------------------------------------------------------------------------
def bvh(ob):
    ob.data.calc_loop_triangles()
    return BVHTree.FromPolygons([v.co for v in ob.data.vertices], [tuple(t.vertices) for t in ob.data.loop_triangles])


def push_out(ob, tree, gap, reach=.12):
    """Keep cloth outside of a body."""
    p = co(ob)
    for i, q in enumerate(p):
        h = tree.find_nearest(Vector(q), reach)
        if h[0] is not None:
            s = (Vector(q) - h[0]).dot(h[1])
            if s < gap:
                p[i] = np.array(h[0] + h[1] * gap)
    set_co(ob, p)
    return ob


def cull(ob, dead):
    """Delete the vertices of the boolean mask."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(dead)[0]], context='VERTS')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    return ob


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
    """Low mesh of a garment without the inside that nobody sees; `axis(p)` = the nearest points of the middle line it hangs around."""
    lo = B.make_low(high, tris, keep_loose=True)
    p, n = co(lo), normals(lo)
    side = np.einsum('ij,ij->i', unit(p - axis(p)), n)
    inner = side < -.2
    edge = np.nonzero(np.abs(side) < .45)[0]
    ke = KDTree(max(1, len(edge)))
    for i in edge:
        ke.insert(p[i], int(i))
    ke.balance()
    bm = bmesh.new()
    bm.from_mesh(lo.data)
    dead = [f for f in bm.faces if all(inner[v.index] for v in f.verts) and min(ke.find(v.co)[2] or 0 for v in f.verts) > keep]
    n0 = len(bm.faces)
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(lo.data)
    mg.log(f'{high.name}: {n0} -> {len(bm.faces)} faces, inside removed')
    bm.free()
    return lo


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


def sheet(name, fn, nu=60, nv=24, thick=.012, mat=None):
    """Plate from fn(U, V) -> (..., 3), U and V in 0..1."""
    U, W = np.meshgrid(np.linspace(0, 1, nu), np.linspace(0, 1, nv))
    p = fn(U, W).reshape(-1, 3)
    f = [(j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu - 1)]
    return S.solidify(mg.util.new_obj(name, p, f, mat), thick, 0)


def bar(name, pts, w, t, up, sub=None, mat=None):
    """Flat iron or batten: half width w, half thickness t; `up` points along the thickness."""
    pts = np.asarray(pts, float)
    return S.tube(name, pts, [(w, t)] * len(pts), sub=sub or max(10, len(pts) * 6), up=up, section=SQ, mat=mat)


def arc(z, rx, ry, a0, a1, yc=0.0, tilt=0.0, n=13):
    """Row of a hanging cloth: angles from the front (+ = his left), tilt = how much higher the end a1 is."""
    a = np.radians(np.linspace(a0, a1, n))
    return np.stack([np.sin(a) * rx, yc - np.cos(a) * ry, z + tilt * np.linspace(0, 1, n)], 1)


# --- materials -------------------------------------------------------------------------------------------------------
def with_mail(m):
    """Rows of rings from the point attribute ob_mail (ring units), dark between them."""
    g = MT.G(m.node_tree)
    b = B._principled(m)
    uv = g.node('ShaderNodeSeparateXYZ', [g.attr('ob_mail', 1)], out=0)
    sep = uv.node
    u, v = sep.outputs[0], sep.outputs[1]
    row = g.math('FLOOR', v)
    fx = g.sub(g.math('FRACT', g.add(u, g.mul(g.math('MODULO', row, 2.0), .5))), .5)
    fy = g.sub(g.math('FRACT', v), .5)
    r = g.math('SQRT', g.add(g.mul(fx, fx), g.mul(g.mul(fy, fy), .8)))
    ring = g.sub(1.0, g.step(g.math('ABSOLUTE', g.sub(r, .36)), .05, .17))
    old = b.inputs['Base Color'].links[0].from_socket
    g.put(b.inputs['Base Color'], g.mix(g.mul(g.sub(1.0, ring), .72), old, '#0f0c0a'))
    nb = m.node_tree.nodes.new('ShaderNodeBump')
    nb.inputs['Strength'].default_value, nb.inputs['Distance'].default_value = 1.0, .006
    g.put(nb.inputs['Height'], ring)
    if b.inputs['Normal'].links:
        g.put(nb.inputs['Normal'], b.inputs['Normal'].links[0].from_socket)
    m.node_tree.links.new(nb.outputs[0], b.inputs['Normal'])
    return m


def mail_uv(ob, u, v, ring=.021):
    set_attr(ob, 'ob_mail', np.stack([u / ring + 400, v / (ring * .8) + 400, np.zeros(len(u))], 1))


def mats():
    # Values: bones, helmet and the parchment are the light group, the lid is the middle, cloth and mail stay dark.
    bone = dict(base='#8f8265', dark='#54493a', light='#ada07f', edge='#cdc09a', edge_amount=.5, tint='#54392a', tint_amount=.45, dirt='#1a120c', grime='#2a2018', grime_amount=.75, grime_z=(.0, .55), macro=7)
    cloth = dict(tint='#2c1f1d', tint_amount=.3, edge='#8a7059', edge_amount=.5, dirt='#0f0a08', grime='#241b15', grime_amount=.7, grime_z=(.25, .75), macro=5)
    iron = dict(grime_amount=0, base='#523f36', dark='#2f2724', light='#754b36', edge='#aba093', edge_amount=.8, metal=.25)
    return dict(
        bone=MT.bone('bone', **bone),
        skull=MT.bone('skull', **{**bone, 'base': '#c4b794', 'dark': '#6e614a', 'light': '#ddd1ab', 'edge': '#f0e7ca', 'grime_amount': 0}),
        hollow=MT.smart('hollow', None, base='#15100d', dark='#0c0908', light='#1e1713', rough=.95, edge_amount=0, grime_amount=0, streaks=0, bump=0),
        mail=with_mail(MT.rusted_iron('mail', base='#67625a', dark='#45403b', light='#8b857a', tint='#6b4230', tint_amount=.45, patina='#6b4029', patina_amount=.35, patina_scale=8, metal=.3, rough=.6, edge='#aaa396', edge_amount=.4, grime_amount=0, bump=.2, streaks=.3)),
        steel=MT.blackened_steel('steel', base='#76746c', dark='#4d4b47', light='#949086', tint='#634433', tint_amount=.35, edge='#c9c2b0', edge_amount=.6, metal=.35, rough=.48, patina='#70432c', patina_amount=.42, patina_scale=9, grime_amount=0, scratches=.6),
        iron=MT.rusted_iron('iron', detail=2, **iron),
        nail=MT.rusted_iron('nail', detail=3, **{**iron, 'base': '#6a5c53', 'light': '#8a7362', 'edge': '#c4b9a8'}),
        brown=MT.wool('brown', base='#4d3026', dark='#2c1a13', light='#6a4231', pattern_scale=2, **cloth),
        drab=MT.wool('drab', base='#9a8d74', dark='#63584a', light='#b4a68a', pattern_scale=2, **{**cloth, 'edge': '#c6b798', 'tint': '#5c493d'}),
        wood=MT.wood('wood', base='#6b5744', dark='#3c2e24', light='#8d765d', tint='#513d31', edge='#b09c80', edge_amount=.65, grime_amount=0, detail=1.3, dirt='#0d0907'),
        rim=MT.wood('rim', base='#5a4738', dark='#33271f', light='#75604b', edge='#9d886b', edge_amount=.6, grime_amount=0, detail=1.3, dirt='#0d0907'),
        shaft=MT.wood('shaft', base='#a4926d', dark='#6b5a40', light='#bfae87', tint='#7d684a', edge='#d8c9a2', dirt='#2b2117', grime_amount=0, detail=2),     # dry ash: the weapon to dodge is paler than the man
        honed=MT.blackened_steel('honed', base='#b9b4a5', dark='#8d887b', light='#d2cdbe', tint='#7d5f4a', tint_amount=.2, edge='#e8e3d4', edge_amount=.7, metal=.12, rough=.42, patina='#70432c', patina_amount=.12, patina_scale=14, grime_amount=0, scratches=.6),
        leather=MT.leather('leather', base='#3a2920', light='#553d2e', edge='#80644a', grime_amount=.3, detail=1.5),
        vellum=MT.linen('vellum', base='#b9aa84', dark='#85744f', light='#d3c6a0', edge='#ded3b0', tint='#6b4d31', tint_amount=.45, dirt='#2f2115', grime_amount=0, pattern=None, detail=2, streaks=.3),
        ink=MT.linen('ink', base='#3b2c20', dark='#2a1e16', light='#4e3c2b', grime_amount=0, pattern=None, edge_amount=0),
        seal=MT.wax('seal', base='#74291f', dark='#451812', light='#963d30', edge='#b76654', tint='#401712', dirt='#1a0a08', grime_amount=0),
        cord=MT.linen('cord', base='#6b5b41', dark='#40341f', light='#8a7856', grime_amount=0, detail=2),
        bell=MT.bronze('bell', detail=3, grime_amount=0, patina_amount=.4, metal=.6),
    )


# --- head ------------------------------------------------------------------------------------------------------------
def skull(M):
    ob = [S.skull('sk', SK, .235, jaw=False, seed=4), S.ball('occ', SK + (0, .05, .01), (.076, .075, .07))]
    for m in (-1, 1):
        ob += [S.tube('zyg', [SK + (.050 * m, -.062, -.034), SK + (.071 * m, -.035, -.030), SK + (.078 * m, .005, -.022)], [(.012, .009), (.009, .007), (.010, .009)], seg=8, sub=12),
               S.tube('brow', [SK + (.010 * m, -.096, .008), SK + (.038 * m, -.093, .018), SK + (.066 * m, -.070, .008)], [.0105, .012, .009], seg=8, sub=12),
               S.tube('maxil', [SK + (.040 * m, -.062, -.045), SK + (.030 * m, -.075, -.075)], [.013, .011], seg=8, sub=8)]
    for x in np.linspace(-.026, .026, 6):
        ob.append(S.tube('tooth', [SK + (x, -.092 + abs(x) * .55, -.078), SK + (x * 1.05, -.094 + abs(x) * .5, -.103)], [.0062, .0042], seg=6, sub=5))
    o = K.fuse(ob, .0044, 'skull')
    # the sockets must still be black at this distance
    p = co(o) - SK
    n = normals(o)
    for q, r, d in (((.032, -.088, -.014), .026, .030), ((-.032, -.088, -.014), .026, .030), ((0, -.098, -.046), .013, .018)):
        w = 1 - sm(.55, 1.0, np.linalg.norm((p - q) * (1, .55, 1.1), axis=1) / r)
        p = p + np.array([0, 1, 0]) * (w * d)[:, None]
    set_co(o, p + SK)
    K.displace(o, .0025, 22, 3, 3, 'ridged')
    mg.set_mat(o, M['skull'])
    c = SK.copy()

    def black(q):
        k = q - c
        eye = np.minimum(np.linalg.norm((k - (.032, -.070, -.014)) / (.020, .030, .018), axis=1), np.linalg.norm((k - (-.032, -.070, -.014)) / (.020, .030, .018), axis=1))
        nose = np.linalg.norm((k - (0, -.085, -.046)) / (.010, .016, .014), axis=1)
        return np.minimum(eye, nose) < 1
    return paint(o, M['hollow'], black)


def jaw(M):
    j = SK + (0, .004, -.040)
    ob = [S.tube('jaw', [j + (.062, .008, .006), j + (.054, -.012, -.050), j + (.028, -.074, -.070), j + (0, -.090, -.073), j + (-.028, -.074, -.070), j + (-.054, -.012, -.050), j + (-.062, .008, .006)], [(.007, .016), (.008, .017), (.009, .013), (.010, .015), (.009, .013), (.008, .017), (.007, .016)], seg=10, sub=36)]
    for x in np.linspace(-.024, .024, 5):
        ob.append(S.tube('tooth', [j + (x, -.086 + abs(x) * .55, -.064), j + (x, -.086 + abs(x) * .55, -.042)], [.006, .0045], seg=6, sub=5))
    o = K.fuse(ob, .0044, 'jaw')
    K.displace(o, .0022, 24, 3, 5, 'ridged')
    return mg.set_mat(o, M['skull'])


def helm_pt(a, v, off=0.0):
    """Sallet: a = azimuth (0 face, + his left), v 0 crown .. 1 brow line .. 2 rim (skirt and tail)."""
    a, v = np.broadcast_arrays(np.asarray(a, float), np.asarray(v, float))
    r, A_ = np.radians(a), np.abs((a + 180) % 360 - 180)
    th, s = np.clip(v, 0, 1) * np.pi / 2, np.clip(v - 1, 0, 1)
    drop = np.interp(A_, [0, 30, 46, 66, 100, 150, 180], [-.004, .002, .036, .094, .100, .100, .118])
    flare = np.interp(A_, [0, 40, 90, 125, 155, 180], [.012, .006, .010, .030, .092, .138])
    ry = np.interp(A_, [0, 60, 120, 180], [.119, .124, .134, .140])
    rise = np.interp(A_, [0, 35, 70], [.018, .012, 0]) * np.sin(th) ** 3
    R_ = np.sin(th)
    x = np.sin(r) * ((.109 + off) * R_ + flare * s ** 1.6)
    y = -np.cos(r) * ((ry + off) * R_ + flare * s ** 1.6)
    z = (.116 + off) * np.cos(th) + rise - drop * s + .011 * np.exp(-(x / .013) ** 2) * (1 - .6 * R_)
    return HC + np.stack([x, y, z], -1)


def helm(M):
    shell = sheet('sallet', lambda U, W: helm_pt(U * 360 - 180, W * 2), 120, 60, .011)
    a = np.linspace(-180, 180, 90)
    rim = S.tube('rim', helm_pt(a[:-1], 1.97, .002), .0085, seg=8, sub=150, closed=True)
    ob = [shell, rim]
    ob.append(sheet('browband', lambda U, W: helm_pt(-66 + 132 * U, .80 + .24 * W, .007), 60, 10, .010))
    ob.append(S.tube('comb', helm_pt(np.where(np.linspace(-1, 1, 15) < 0, 0, 180), np.abs(np.linspace(-1, 1, 15)) * np.where(np.linspace(-1, 1, 15) < 0, .82, 1.25), .004), [(.010, .009)] * 15, seg=8, sub=50))
    o = K.fuse(ob, .0052, 'helm', smooth_it=1, mat=M['steel'])
    K.dent(o, 9, (.03, .055), .12, 12, lambda P, N: (P[:, 2] > HC[2] - .03).astype(float))
    K.chip(o, 26, (.010, .022), .45, 13, lambda P, N: (P[:, 2] < HC[2] - .05).astype(float))
    K.displace(o, .006, 6, 2, 14, vector=True)
    K.displace(o, .0014, 40, 3, 15)
    return pushed_back(o)


def pushed_back(o, deg=8):
    """The sallet sits towards the neck: the brim clears brow and teeth for a camera above."""
    a = math.radians(-deg)
    T = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])
    return S.deform(o, lambda p, n: (p - HC) @ T.T + HC)


CROWN = [(18, .64, .115), (-31, .60, .090), (58, .62, .135), (-78, .66, .125), (101, .58, .100), (-122, .60, .140), (148, .62, .120), (-167, .60, .095), (-10, .22, .085)]


def helm_nails(M):
    ob = []
    for i, (a, v, L) in enumerate(CROWN):
        p = helm_pt(a, v)
        d = unit((p - HC) * (1, 1, .85) + (0, 0, .055))
        d = unit(d + S.rng(40 + i).normal(0, .13, 3))
        ob.append(S.nail('n', p + d * L, -d, L + .05, .019 if i != 5 else .023, bend=.22, seed=60 + i, mat=M['nail']))
    return [pushed_back(o) for o in ob]


# --- torso -----------------------------------------------------------------------------------------------------------
def yc(z):
    return np.interp(z, [.95, 1.07, 1.25, 1.50], [.017, .014, -.002, -.018])


def ribs(t, M):
    """Rib cage and loins; what is between the ribs is nearly black."""
    J = lambda b, f=0.0: R.J(t, b, f)
    zz = np.array([1.13, 1.19, 1.27, 1.36, 1.44, 1.495])
    rx, ry = np.array([.108, .132, .148, .148, .118, .070]), np.array([.082, .100, .112, .110, .088, .058])
    c = np.stack([zz * 0, yc(zz), zz], 1)
    hull = S.tube('hull', c, np.stack([rx - .020, ry - .020], 1), seg=32, sub=30, mat=M['hollow'])
    ob = []
    f = lambda z, a, off=0.0: np.stack([np.sin(np.radians(a)) * (np.interp(z, zz, rx) + off), yc(z) - np.cos(np.radians(a)) * (np.interp(z, zz, ry) + off), z], -1)
    for i, z0 in enumerate((1.465, 1.415, 1.360, 1.305, 1.250, 1.200)):
        for m in (-1, 1):
            a = np.linspace(172, (24, 16, 14, 17, 30, 52)[i], 16)
            z = z0 - .055 * (1 - np.cos(np.radians(180 - a))) / 2 * 1.4 + .006 * np.sin(a / 21 + i + m)
            ob.append(S.tube('rib', f(z, a * m), np.interp(a, [20, 90, 170], [.0125, .0155, .0135]), seg=8, sub=34))
    ob += [S.tube('sternum', [f(1.43, 0., .004), f(1.35, 0., .006), f(1.285, 0., .004)], [(.024, .010), (.020, .010), (.012, .008)], seg=10, sub=14)]
    for i, z in enumerate(np.linspace(1.03, 1.50, 10)):                # vertebrae
        y = yc(z) + np.interp(z, [1.03, 1.13, 1.3, 1.5], [.02, .055, .092, .05])
        ob += [S.ball('v', (.004 * (-1) ** i, y, z), (.030, .030, .021)), S.tube('sp', [(0, y + .02, z), (0, y + .052, z - .018)], [.013, .007], seg=8)]
        if z < 1.14:
            ob.append(S.tube('tr', [(-.052, y + .008, z), (0, y, z), (.052, y + .008, z)], [.008, .013, .008], seg=8))
    for m, s in ((1, '_L'), (-1, '_R')):
        ob += [S.tube('clav', [(.02 * m, -.105, 1.462), (.10 * m, -.085, 1.482), J('upperarm' + s) + (0, -.01, .022)], [.013, .012, .016], seg=8, sub=14),
               S.tube('scap', [(.075 * m, .085, 1.44), (.10 * m, .098, 1.36), (.085 * m, .092, 1.27)], [(.040, .010), (.046, .010), (.014, .008)], seg=10, sub=12, up=(0, 1, 0)),
               S.tube('acr', [(.085 * m, .09, 1.43), J('upperarm' + s) + (0, .012, .026)], [.014, .018], seg=8)]
    o = K.fuse(ob, .0056, 'ribs', mat=M['bone'])
    K.displace(o, .0025, 24, 3, 21, 'ridged')
    K.displace(o, .007, 5, 2, 22, vector=True)
    return [o, hull]


def neck(t, M):
    a, b = R.J(t, 'neck', -.1), R.J(t, 'head', .10)
    ob = [S.tube('core', [a, (a + b) / 2, b], .022, seg=10, sub=10)]
    for i, f in enumerate(np.linspace(.05, .92, 5)):
        p = a + (b - a) * f
        ob += [S.ball('v', p, (.033, .033, .012)), S.tube('s', [p + (0, .02, 0), p + (0, .052, -.012)], [.012, .007], seg=8)]
    o = K.fuse(ob, .0052, 'neck', mat=M['bone'])
    return K.displace(o, .002, 30, 2, 23, 'ridged')


def pelvis(t, M):
    ob = [S.ball('sac', (0, .075, .985), (.05, .028, .07))]
    for m, s in ((1, '_L'), (-1, '_R')):
        ob += [S.tube('il', [(.035 * m, .085, 1.03), (.105 * m, .045, 1.055), (.128 * m, -.030, 1.015)], [(.045, .012), (.05, .012), (.03, .012)], seg=10, sub=14, up=(m, .4, 0)),
               S.ball('ac', R.J(t, 'thigh' + s), (.042, .045, .05)), S.tube('pub', [R.J(t, 'thigh' + s), (.05 * m, -.045, .915), (0, -.055, .905)], [.022, .016, .018], seg=8, sub=10),
               S.tube('isch', [R.J(t, 'thigh' + s) + (-.01 * m, .02, -.02), (.055 * m, .03, .845)], [.024, .02], seg=8)]
    o = K.fuse(ob, .0068, 'pelvis', mat=M['bone'])
    return K.displace(o, .003, 22, 3, 24, 'ridged')


def mail(M):
    """Hauberk: eaten away over the right ribs, long and ragged on the left, pulled in by the belt over a waist that is not there."""
    rows = [(1.520, .066, .062), (1.500, .118, .090), (1.468, .186, .112), (1.395, .200, .146), (1.285, .186, .146), (1.165, .152, .126), (1.065, .128, .112), (.985, .160, .148), (.880, .192, .180), (.790, .204, .194)]
    q = np.linspace(0, 360, 25)[:-1]
    cur = [np.stack([np.sin(np.radians(q)) * rx, yc(z) - np.cos(np.radians(q)) * ry, np.full(24, z) - (.012 * np.abs(np.sin(np.radians(q))) if z > 1.45 else 0)], 1) for z, rx, ry in rows]
    o = S.cloth('mail', cur, closed=True, res=(150, 90), folds=9, fold_amp=.012, fold_top=.2, torn=.30, rips=5, holes=0, thick=0, seed=17)
    p = co(o)
    h = np.linalg.norm((p - (-.098, -.125, 1.185)) / (.105, .11, .125), axis=1) + noise.fbm(p, 13, 3, 6) * .55
    h2 = np.linalg.norm((p - (.10, .13, 1.12)) / (.05, .08, .055), axis=1) + noise.fbm(p, 18, 3, 8) * .5
    cull(o, (np.minimum(h, h2) < 1) | ((p[:, 0] < -.02) & (p[:, 2] < .93 + .05 * noise.fbm(p, 15, 2, 9))))
    S.solidify(o, .015, 0)
    mg.set_mat(o, M['mail'])
    K.remesh(o, .0088)
    K.smooth(o, 1)
    K.displace(o, .010, 6, 3, 18, vector=True)
    K.displace(o, .004, 14, 3, 19, 'ridged')
    p = co(o)
    mail_uv(o, np.arctan2(p[:, 0], -(p[:, 1] - yc(p[:, 2]))) * .165, p[:, 2])
    return o


def sleeve(t, m, M):
    s = '_L' if m > 0 else '_R'
    sh, el = R.J(t, 'upperarm' + s), R.J(t, 'forearm' + s)
    d = unit(el - sh)
    f = unit(np.array([0, -1.0, 0]) - d * -d[1])
    x = np.cross(d, f)
    L = np.linalg.norm(el - sh)
    a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
    rows = [(-.17, .030), (-.13, .062), (.02, .080), (.30, .073), (.55, .076), (.86 if m > 0 else .70, .086)]
    cur = [sh + d * L * k + (np.outer(np.cos(a), f) * 1.08 + np.outer(np.sin(a), x)) * r for k, r in rows]
    o = S.cloth('sleeve' + s, cur, closed=True, res=(60, 40), folds=4, fold_amp=.010, fold_top=.2, torn=.34, rips=3, thick=.014, seed=25 + m, mat=M['mail'])
    K.remesh(o, .0085)
    K.displace(o, .006, 8, 3, 27 + m, vector=True)
    p = co(o) - sh
    mail_uv(o, np.arctan2(p @ x, p @ f) * .075, p @ d)
    return o, lambda P: sh + np.outer(np.clip((P - sh) @ d, 0, L), d)


def surcoat(M, TB):
    """Parted per pale: brown on his right, drab on his left. The front hangs from one shoulder."""
    half = lambda P: (P[:, 0] > .012 + .022 * noise.fbm(P, 7, 2, 3)).astype(float)
    out = {}
    rows = [arc(1.462, .176, .116, -4, 88, -.015, .030), arc(1.395, .196, .168, -22, 76, -.006, .02), arc(1.285, .186, .172, -36, 66, 0), arc(1.165, .156, .150, -44, 62, .006), arc(1.060, .132, .134, -48, 62, .012),
            arc(.975, .170, .178, -48, 60, .012), arc(.82, .205, .222, -48, 56, .012), arc(.62, .225, .245, -46, 52, .012), arc(.40, .235, .258, -42, 46, .012)]
    out['front'] = (rows, 3, .40, 5, 31)
    rows = [arc(1.480, .178, .110, 90, 270, -.015), arc(1.440, .200, .150, 95, 265, -.010), arc(1.360, .206, .170, 108, 254, -.004), arc(1.250, .190, .166, 112, 250, 0), arc(1.150, .156, .148, 116, 246, .006), arc(1.060, .134, .132, 118, 244, .012),
            arc(.975, .172, .172, 118, 242, .012), arc(.80, .215, .225, 122, 240, .014), arc(.56, .245, .262, 126, 236, .016), arc(.26, .265, .295, 130, 232, .018)]
    out['back'] = (rows, 4, .34, 6, 41)
    res = {}
    for k, (cur, folds, torn, rips, seed) in out.items():
        c = S.cloth('sur_' + k, cur, res=(110, 130), folds=folds, fold_amp=.034, fold_top=.10, torn=torn, rips=rips, holes=4, thick=.015, seed=seed, mat=M['brown'])
        K.remesh(c, .0092)
        K.displace(c, .005, 10, 4, seed + 1, 'ridged')
        K.displace(c, .012, 4, 3, seed + 2, vector=True)
        push_out(c, TB, .010, .06)
        K.smooth(c, 1)
        res[k] = paint(c, M['drab'], half)
    for k, mid, rows, seed in (('left', 88, [(1.035, .138, .125, 1), (.93, .190, .165, 1), (.74, .222, .19, .85), (.50, .235, .20, .55)], 51), ('right', -92, [(1.035, .138, .125, 1), (.93, .188, .165, 1), (.78, .218, .19, .8), (.60, .23, .20, .5)], 56)):
        c = S.cloth('sur_' + k, [arc(z, a, b, mid - 34 * w, mid + 34 * w, .014) for z, a, b, w in rows], res=(60, 70), folds=3, fold_amp=.020, fold_top=.3, torn=.36, rips=2, holes=1, thick=.015, seed=seed, mat=M['drab' if k == 'left' else 'brown'])
        K.remesh(c, .0092)
        K.displace(c, .010, 5, 3, seed + 1, vector=True)
        push_out(c, TB, .014, .06)
        res[k] = c
    return res


def belt(M):
    a = np.radians(np.arange(0, 360, 20.0))
    P = lambda off, a: np.stack([np.sin(a) * (.151 + off), .012 - np.cos(a) * (.149 + off), 1.045 - .022 * np.sin(a + .4)], -1)
    o = S.tube('belt', P(0, a), [(.031, .011)] * len(a), seg=10, sub=70, closed=True, up=(0, 0, 1), mat=M['leather'])
    K.remesh(o, .0065)
    K.displace(o, .003, 14, 3, 33, 'ridged')
    f = P(.013, np.radians(-14.0))
    buckle = S.tube('buckle', [f + np.array(q) for q in ((-.030, .004, -.032), (.030, -.004, -.032), (.030, -.004, .032), (-.030, .004, .032))], .0075, seg=8, sub=28, closed=True, mat=M['nail'])
    studs = [S.ball('stud', P(.012, np.radians(float(k))), .011, seg=10, mat=M['nail']) for k in (24, 50, 80, -50, -80, 130, 180, 230)]
    return [o, buckle] + studs


def strap(M):
    """Bandolier that carries the spare spears: right shoulder to left hip."""
    pts = [(-.115, -.04, 1.515), (-.085, -.135, 1.445), (-.02, -.190, 1.33), (.070, -.188, 1.20), (.135, -.120, 1.10), (.165, .01, 1.07), (.115, .150, 1.11), (.0, .200, 1.24), (-.095, .165, 1.40), (-.128, .06, 1.500)]
    q = S.spline(pts, 64, closed=True)
    # the flat side lies on the body: build it from the outward direction
    c = np.stack([q[:, 0] * 0, yc(q[:, 2]), q[:, 2]], 1)
    T = unit(np.roll(q, -1, 0) - np.roll(q, 1, 0))
    N = unit((q - c) - T * np.einsum('ij,ij->i', q - c, T)[:, None])
    W = np.cross(T, N)
    ring = lambda w, h: [q[:, None] + W[:, None] * (np.array([s[0] for s in SQ])[None, :, None] * w) + N[:, None] * (np.array([s[1] for s in SQ])[None, :, None] * h)][0]
    v, f = S._skin(list(ring(.022, .0075)), True, False)
    o = S._fix(mg.util.new_obj('strap', v, f, M['leather']))
    lo_i = np.arange(0, 64, 4)
    sq = [(1, 1), (-1, 1), (-1, -1), (1, -1)]
    lv = [q[i] + W[i] * a * .0225 + N[i] * b * .008 for i in lo_i for a, b in sq]
    rings = np.array(lv).reshape(len(lo_i), 4, 3)
    v, f = S._skin(list(rings), True, False)
    lo = tri(S._fix(mg.util.new_obj('strap_lo', v, f)))
    K.remesh(o, .0058)
    K.displace(o, .0025, 18, 3, 35, 'ridged')
    pins = [S.ball('pin', q[i] + N[i] * .010, .0095, seg=8, mat=M['nail']) for i in range(3, 60, 6)]
    return [o] + pins, lo


def shoulder(t, M):
    """Three rusted lames over the right shoulder, one nail driven in."""
    c = R.J(t, 'upperarm_R') + (.012, .010, -.012)

    def dome(k, phi, psi, pinch=0.0):
        def F(U, W):
            a, b = np.radians(phi[0] + (phi[1] - phi[0]) * W), np.radians(psi[0] + (psi[1] - psi[0]) * U)
            cb = np.cos(b) ** .72
            fl = 1 + pinch * W ** 3
            return np.stack([c[0] - .126 * k * fl * cb * np.sin(a), c[1] + .128 * k * np.sin(b), c[2] + .108 * k * fl * cb * np.cos(a)], -1)
        return F
    ob = [sheet('l1', dome(1.0, (-34, 52), (-76, 78), .06), 60, 30, .012), sheet('l2', dome(1.05, (40, 78), (-70, 72), .07), 60, 16, .012), sheet('l3', dome(1.08, (68, 104), (-62, 64), .08), 60, 16, .012)]
    ob.append(S.tube('edge', [dome(1.012, (-34, 52), (-76, 78), .06)(np.array(u), np.array(1.0)) for u in np.linspace(.04, .96, 14)], .0085, seg=8, sub=40))
    o = K.fuse(ob, .0056, 'spaulder', mat=M['steel'])
    K.dent(o, 7, (.03, .06), .14, 71)
    K.chip(o, 18, (.012, .028), .5, 72, lambda P, N: (P[:, 2] < c[2] + .03).astype(float))
    K.displace(o, .008, 5, 2, 73, vector=True)
    K.displace(o, .0015, 40, 3, 74)
    p = dome(1.0, (-34, 52), (-76, 78))(np.array(.36), np.array(.55))
    d = unit(p - c + (0, 0, .03))
    n = [S.nail('n', p + d * .085, -d, .13, .020, seed=75, mat=M['nail'])]
    for u, w in ((.12, .85), (.88, .84), (.5, .93)):
        q = dome(1.03, (-34, 52), (-76, 78))(np.array(u), np.array(w))
        n.append(S.ball('riv', q, .012, seg=10, mat=M['nail']))
    return [o] + n


# --- limbs -----------------------------------------------------------------------------------------------------------
def long_bone(name, a, b, r, ends, bow=(0, -1, 0), k=.010, seed=0, M=None):
    """Shaft with two knuckles at each end. ends = (radius a, radius b)."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    s = unit(np.cross(d, bow))
    f = np.array(bow, float)
    return [S.tube(name, [a, a * .72 + b * .28 + f * k, (a + b) / 2 + f * k, a * .28 + b * .72 + f * k * .6, b], [ends[0] * .72, r * 1.08, r * .92, r * 1.02, ends[1] * .72], seg=12, sub=26),
            S.ball('k1', b + s * ends[1] * .55, (ends[1] * .78,) * 3), S.ball('k2', b - s * ends[1] * .55, (ends[1] * .74,) * 3), S.ball('k3', a + s * ends[0] * .25, (ends[0],) * 3)]


def humerus(t, m, M):
    s = '_L' if m > 0 else '_R'
    o = K.fuse(long_bone('hum', R.J(t, 'upperarm' + s), R.J(t, 'forearm' + s), .0205, (.036, .036)), .0056, 'humerus' + s, mat=M['bone'])
    return K.displace(K.displace(o, .0028, 22, 3, 80 + m, 'ridged', stretch=(1.2, 1.2, .5)), .006, 6, 2, 81 + m, vector=True)


def forearm(t, m, M):
    s = '_L' if m > 0 else '_R'
    el, wr = R.J(t, 'forearm' + s), R.J(t, 'hand' + s)
    d = unit(wr - el)
    F = np.array([0, -1.0, 0])
    ob = [S.tube('ulna', [el - F * .020, el * .6 + wr * .4 - F * .024, wr - F * .017], [.024, .0145, .014], seg=10, sub=20), S.tube('ole', [el - F * .012 - d * .022, el - F * .034 + d * .01], [.017, .02], seg=10),
          S.tube('radius', [el + F * .018, el * .6 + wr * .4 + F * .023, wr + F * .015], [.021, .0155, .022], seg=10, sub=20), S.ball('carp', wr + d * .012, (.027, .029, .025))]
    out = [K.fuse(ob, .0054, 'fore' + s, mat=M['bone'])]
    K.displace(out[0], .0025, 24, 3, 84 + m, 'ridged')
    x = np.cross(d, F)
    if m < 0:                                                          # a vambrace, split and tied on
        L = np.linalg.norm(wr - el)
        fn = lambda U, W: (el + d * (L * (.20 + .62 * W))[..., None] + (np.cos(np.radians(-150 + 300 * U)) * (.054 - .010 * W + .012 * np.maximum(0, .2 - W)))[..., None] * F * 1.05 + (np.sin(np.radians(-150 + 300 * U)) * (.050 - .010 * W + .012 * np.maximum(0, .2 - W)))[..., None] * x)
        v = K.remesh(sheet('vamb', fn, 50, 24, .011, M['steel']), .0055)
        K.smooth(v, 1)
        K.dent(v, 5, (.02, .04), .14, 86)
        K.chip(v, 10, (.01, .02), .5, 87)
        out.append(v)
        for k in (.30, .70):
            c = el + d * L * k
            out.append(S.tube('tie', [c + (np.cos(q) * F + np.sin(q) * x) * (.060 - .012 * k) for q in np.radians(np.arange(0, 360, 30.0))], (.008, .005)[0], seg=6, sub=30, closed=True, mat=M['leather']))
    else:                                                              # rag bandage
        w = np.linspace(0, 2 * np.pi * 3.5, 60)
        L = np.linalg.norm(wr - el)
        out.append(S.tube('wrap', [el + d * L * f + (np.cos(q) * F * 1.15 + np.sin(q) * x) * .036 for q, f in zip(w, np.linspace(.42, .78, 60))], [(.014, .006)] * 60, seg=8, sub=140, up=None, mat=M['cord']))
    return out


def hand(t, m, M):
    s = '_L' if m > 0 else '_R'
    wr, hd = R.J(t, 'hand' + s), R.J(t, 'hand' + s, 1)
    n = np.array([-m * .707, 0, -.707])
    o = K.fuse([S.hand('hand', wr, hd - wr, n, size=.215, curl=90, spread=3, side=m, thin=.95, seed=5 + m), S.ball('carp', wr, (.026, .028, .026))], .0050, 'hand' + s, mat=M['bone'])
    return K.displace(o, .002, 26, 2, 88 + m, 'ridged')


def leg(t, m, M):
    s = '_L' if m > 0 else '_R'
    hp, kn, an, bl, to = R.J(t, 'thigh' + s), R.J(t, 'shin' + s), R.J(t, 'foot' + s), R.J(t, 'foot' + s, 1), R.J(t, 'toe' + s, 1)
    F = np.array([0, -1.0, 0])
    X_ = np.array([m, 0, 0.0])
    fem = K.fuse(long_bone('fem', hp, kn + (0, 0, .012), .0245, (.040, .042), k=.014) + [S.ball('troch', hp + X_ * .034 + (0, 0, -.03), (.026, .028, .034))], .0062, 'femur' + s, mat=M['bone'])
    K.displace(fem, .003, 20, 3, 90 + m, 'ridged', stretch=(1.2, 1.2, .5))
    d = unit(an - kn)
    sh = K.fuse([S.tube('tib', [kn + (0, 0, -.018), kn * .7 + an * .3 + F * .012, kn * .3 + an * .7 + F * .006, an + (0, 0, .004)], [.036, .021, .017, .026], seg=12, sub=22), S.ball('plat', kn + (0, 0, -.022), (.044, .034, .020)),
                 S.tube('fib', [kn + X_ * .032 + (0, .012, -.04), kn * .5 + an * .5 + X_ * .027 + (0, .014, 0), an + X_ * .024 + (0, .004, -.004)], [.014, .0105, .016], seg=8, sub=20), S.ball('pat', kn + F * .040 + (0, 0, .004), (.024, .016, .028))], .0056, 'shin' + s, mat=M['bone'])
    K.displace(sh, .0025, 22, 3, 92 + m, 'ridged')
    shin = [sh]
    if m > 0:                                                          # a greave with a knee cop on the left
        L = np.linalg.norm(an - kn)
        x = np.cross(d, F)
        k = lambda W: np.interp(W, [0, .12, .35, .75, 1], [.060, .050, .056, .044, .050])
        fn = lambda U, W: kn + d * (L * (.02 + .86 * W))[..., None] + (np.cos(np.radians(-115 + 230 * U)) * k(W) * 1.12)[..., None] * F + (np.sin(np.radians(-115 + 230 * U)) * k(W))[..., None] * x
        g = [sheet('greave', fn, 60, 50, .011), sheet('cop', lambda U, W: kn + (0, 0, .012) + np.stack([np.sin(np.radians(-88 + 176 * U)) * .060 * np.cos(np.radians(-62 + 124 * W)), -np.cos(np.radians(-88 + 176 * U)) * .070 * np.cos(np.radians(-62 + 124 * W)) - .004, .066 * np.sin(np.radians(-62 + 124 * W))], -1), 40, 26, .011)]
        g = K.fuse(g, .0056, 'greave', mat=M['steel'])
        K.dent(g, 6, (.02, .05), .15, 94)
        K.chip(g, 14, (.01, .025), .5, 95)
        K.displace(g, .005, 7, 2, 96, vector=True)
        shin.append(g)
    ob = [S.ball('heel', an - F * .038 + (0, 0, -.046), (.026, .034, .030)), S.ball('tal', an + (0, 0, -.012), (.030, .034, .028)), S.tube('arch', [an + F * .01 + (0, 0, -.018), an * .45 + bl * .55 + (0, 0, .018), bl + (0, 0, .004)], [(.029, .028), (.033, .021), (.041, .015)], seg=12, sub=12)]
    for i, x in enumerate((-.030, -.010, .010, .028)):
        q = 1.25 if i == 0 else 1
        ob.append(S.tube('toe', [an * .5 + bl * .5 + (x * m * .8, 0, .016), bl + (x * m, -.004, .008), bl + (x * 1.2 * m, -.040, .013), to + (x * 1.45 * m, .002 + abs(x) * .5, -.004)], np.array([.012, .0135, .012, .008]) * q, seg=8, sub=14))
    if m > 0:                                                          # what is left of a boot
        ob = [S.tube('boot', [an + (0, .006, .085), an + (0, .004, .02), an * .5 + bl * .5 + (0, .012, .022), bl + (0, 0, .014), to + (0, .012, .004)], [(.052, .058), (.044, .056), (.046, .040), (.050, .030), (.034, .018)], seg=16, sub=26), S.ball('heel', an - F * .038 + (0, 0, -.044), (.038, .042, .036)),
              S.tube('sole', [an - F * .055 + (0, 0, -.068), bl + (0, 0, -.012), to + (0, -.004, -.010)], [(.036, .014), (.052, .013), (.032, .011)], seg=10, sub=16, up=(0, 0, 1))]
    ft = K.fuse(ob, .0058, 'foot' + s, mat=M['leather' if m > 0 else 'bone'])
    K.displace(ft, .003, 20, 3, 97 + m, 'ridged')
    S.deform(ft, lambda p, n: np.column_stack([p[:, :2], np.maximum(p[:, 2], 0)]))
    return fem, shin, ft


# --- weapons ---------------------------------------------------------------------------------------------------------
W_Z, W_W = np.array([-.68, -.65, .33, .62, .65]), np.array([.150, .160, .302, .182, .165])      # half width of the lid along its length


def to_fist(t, m):
    """Local shield (faces -Y, Z up, handle at the origin) or spear (tip +Z, edge X) into the hand of the rest pose."""
    g = fist(t, m)
    Q = np.array([[0, -1.0, 0], [1, 0, 0], [0, 0, 1]]) if m > 0 else frame(np.array([0, -1.0, 0]), EDGE).T
    if m > 0:
        return lambda p, n: p @ Q.T + g
    return lambda p, n: p @ Q + g


EDGE = np.array([-1.0, 0, 0])                                          # wide side of the blade in the rest pose


def frame(z, x):
    """Columns x, y, z."""
    z = unit(z)
    x = unit(x - z * (x @ z))
    return np.stack([x, np.cross(z, x), z], 1)


HAND_Y, HAND_Z = .072, .06                                             # the handle lies behind the boards and a little above the middle


def shield(M):
    """Coffin lid, face -Y: three boards of unequal length, a raised rim that is broken at one corner, two iron straps, battens and a handle."""
    w = lambda z: np.interp(z, W_Z, W_W)
    r = S.rng(3)
    ob = []
    for i, (x0, x1, top, bot, y, tilt) in enumerate(((-.32, -.108, .60, -.655, .004, -.5), (-.099, .092, .665, -.600, -.003, .3), (.101, .32, .575, -.640, .006, .7))):
        z = np.linspace(bot, top, 40)
        jag = lambda n, s: noise.fbm(np.stack([np.linspace(0, 1, n), np.full(n, s), np.zeros(n)], 1), 9, 3, 7 + i)
        L = np.maximum(x0, -w(z)) + .006 * jag(40, 1.0)
        Rr = np.minimum(x1, w(z)) + .006 * jag(40, 5.0)
        k = Rr - L > .02
        z, L, Rr = z[k], L[k], Rr[k]
        n = 7
        xt = np.linspace(Rr[-1], L[-1], n)[1:-1]
        xb = np.linspace(L[0], Rr[0], n)[1:-1]
        o = [(x, zz) for x, zz in zip(Rr, z)] + [(x, z[-1] + .02 * q) for x, q in zip(xt, r.normal(0, 1, n - 2))] + [(x, zz) for x, zz in zip(L[::-1], z[::-1])] + [(x, z[0] + .05 * q) for x, q in zip(xb, r.normal(0, 1, n - 2))]
        b = S.plate(f'board{i}', o, .030, voxel=.0075, bevel=.004, wobble=.004, seed=5 + i, loc=(0, y, 0), rot=(0, 0, tilt), mat=M['wood'])
        K.displace(b, .0045, 24, 4, 9 + i, 'ridged', stretch=(1, 1, .07))
        K.chip(b, 34, (.014, .040), .45, 12 + i)
        ob.append(b)
    # a bite out of the lower left corner of the lid and a split below the right shoulder
    bite = K.fuse([S.ball('b', (.185, 0, -.55), (.075, .09, .10), (0, 0, 0)), S.ball('b', (.150, 0, -.645), (.07, .09, .055))], .012, 'bite')
    K.displace(bite, .03, 9, 3, 4, 'ridged')
    K.boolean(ob[2], bite)
    corner = lambda z, k=0: np.array([w(z) - .012, -.024 + k, z])
    P = [(-w(.625) + .012, .625), (-w(.33) + .014, .33), (-w(-.645) + .012, -.645), (.05, -.640), (w(-.40) - .012, -.395), (w(.33) - .014, .33), (w(.625) - .012, .625)]
    for i, (a, b, x) in enumerate(((0, 1, .01), (1, 2, .012), (2, 3, .0), (4, 5, .012), (5, 6, .01), (6, 0, .012))):
        p, q = np.array([P[a][0], -.026, P[a][1]]), np.array([P[b][0], -.026, P[b][1]])
        e = unit(q - p)
        c = np.array([0, 0, .0])
        inn = unit(np.array([-e[2], 0, e[0]]))
        inn = inn if (c - (p + q) / 2) @ inn > 0 else -inn
        p, q = p + inn * .012 - e * x, q + inn * .012 + e * x
        s = bar(f'rim{i}', [p, p * .5 + q * .5 + (0, -.003, 0) + inn * r.normal(0, .003), q], .025, .0135, (0, -1, 0), sub=30, mat=M['rim'])
        K.remesh(s, .0062)
        K.displace(s, .004, 26, 3, 20 + i, 'ridged', stretch=(.5, 1, .12))
        K.displace(s, .006, 5, 2, 30 + i, vector=True)
        K.chip(s, 18, (.012, .030), .5, 40 + i)
        ob.append(s)
    for i, (z0, z1, x0, x1) in enumerate(((.300, .285, -.335, .335), (-.245, -.285, -.245, .262))):
        q = [(x0 + .012, .030, z0), (x0, -.004, z0), (x0 + .016, -.045, z0), (x0 * .6 + x1 * .4, -.040, z0 * .6 + z1 * .4 + .004), (x0 * .2 + x1 * .8, -.042, z0 * .2 + z1 * .8 - .004), (x1 - .016, -.046, z1), (x1, -.004, z1), (x1 - .012, .030, z1)]
        s = bar(f'iron{i}', q, .027, .0065, (0, -1, .01), sub=90, mat=M['iron'])
        K.remesh(s, .0050)
        K.displace(s, .0022, 26, 3, 50 + i)
        K.displace(s, .004, 6, 2, 52 + i, vector=True)
        ob.append(s)
    for z in (.36, -.30):                                              # behind: battens
        b = bar('batten', [(-w(z) * .86, .026, z), (0, .029, z + .006), (w(z) * .84, .026, z - .004)], .030, .013, (0, 1, 0), sub=20, mat=M['wood'])
        K.remesh(b, .0075)
        K.displace(b, .004, 24, 3, 55, 'ridged', stretch=(.08, 1, 1))
        ob.append(b)
    h = HAND_Z
    ob.append(S.tube('handle', [(-.115, .018, h), (-.085, HAND_Y - .01, h), (0, HAND_Y, h), (.085, HAND_Y - .01, h), (.115, .018, h)], [.017, .015, .0165, .015, .017], seg=10, sub=30, mat=M['leather']))
    return ob


def shield_nails(M):
    ob = []
    r = S.rng(8)
    for x, y, z in ((-.27, -.052, .300), (-.055, -.046, .297), (.055, -.046, .294), (.27, -.052, .287), (-.195, -.050, -.248), (.0, -.048, -.262), (.195, -.052, -.281), (-.165, -.044, .60), (.160, -.044, .60), (-.225, -.043, .03), (.232, -.043, .02), (-.150, -.043, -.61)):
        d = unit(np.array([r.normal(0, .12), 1, r.normal(0, .12)]))
        ob.append(S.nail('n', np.array([x, y - .006, z]), d, .05, .0185 * r.uniform(.9, 1.15), seed=int(r.integers(99)), mat=M['nail']))
    # hammered in without a thought: three that did not go home
    for x, z, L, q in ((-.19, .46, .085, (.5, .6, -.25)), (-.225, .405, .070, (-.3, .7, .35)), (.13, .50, .080, (-.45, .7, -.3))):
        d = unit(np.array(q))
        ob.append(S.nail('n', np.array([x, -.030, z]) - d * L, d, L + .03, .019, bend=.3, seed=int(r.integers(99)), mat=M['nail']))
    return ob


def oath(M):
    """The oath: a strip of vellum under the upper strap, sealed at the end."""
    cur = [[(-.075, -.050, .270), (0, -.052, .272), (.078, -.050, .268)], [(-.078, -.046, .17), (.002, -.056, .17), (.080, -.047, .168)], [(-.074, -.044, .05), (.008, -.050, .05), (.084, -.043, .046)],
           [(-.066, -.050, -.07), (.012, -.046, -.075), (.082, -.056, -.08)], [(-.055, -.066, -.150), (.016, -.056, -.160), (.078, -.080, -.172)]]
    c = S.cloth('oath', cur, res=(60, 90), folds=2, fold_amp=.006, fold_top=.3, torn=.10, rips=2, holes=0, thick=.009, seed=61, mat=M['vellum'])
    K.remesh(c, .0052)
    K.displace(c, .004, 9, 3, 62, vector=True)

    def lines(P):
        row = (P[:, 2] + .004 * noise.fbm(P, 14, 2, 5)) / .026
        k = np.floor(row)
        end = .058 - .03 * ((k * 7.3) % 1) * (k % 3 == 0)
        gap = noise.fbm(np.stack([P[:, 0], k * .37, k * 0], 1), 30, 2, 6) > -.25
        return ((row - k > .38) & (row - k < .74) & (P[:, 0] > -.056) & (P[:, 0] < end) & (P[:, 2] > -.075) & (P[:, 2] < .225) & gap & (P[:, 1] < -.03)).astype(float)
    paint(c, M['ink'], lines)
    s = K.fuse([S.ball('s', (.012, -.066, -.130), (.043, .014, .040)), S.ball('s', (.034, -.064, -.158), (.020, .011, .022)), S.ball('s', (-.018, -.062, -.112), (.022, .010, .020)), S.tube('d', [(.004, -.064, -.15), (.0, -.062, -.20)], [.011, .008], seg=8)], .0045, 'seal', mat=M['seal'])
    K.dent(s, 1, (.030, .031), .22, 1, lambda P, N: ((np.linalg.norm(P - (.012, -.079, -.130), axis=1) < .008)).astype(float))
    return c, s


GRIP_UP, GRIP_DOWN = .80, .90                                          # shaft above and below the fist
BLADE = 1.45, 1.30                                                     # width and length of the head against its outline


def spear(M, length=1.0, seed=0, nails=True, fat=1.0, big=1.0):
    """Tip +Z, grip at the origin, blade wide in X. A pole as thick as a wrist, whittled down where he holds it; two coffin nails through the socket are the lugs."""
    r = S.rng(70 + seed)
    j = lambda: r.normal(0, .007)
    top = GRIP_UP * length
    sh = S.tube('shaft', [(0, 0, -GRIP_DOWN * length), (j(), j(), -.5 * length), (0, 0, -.13), (0, 0, 0), (0, 0, .13), (j(), j(), .45 * length), (0, 0, top)], np.array([.0275, .0325, .0315, .0265, .0315, .0325, .0290]) * fat, seg=12, sub=90, mat=M['shaft'])
    K.remesh(sh, .0068)
    K.displace(sh, .0040, 22, 3, 71 + seed, 'ridged', stretch=(1, 1, .12))
    z0 = top + .02
    kx, kz = BLADE[0] * big, BLADE[1] * big
    o = [(.010, .02), (.030, .075), (.066, .120), (.060, .185), (.034, .285), (.0, .375), (-.032, .280), (-.058, .185), (-.065, .115), (-.030, .075), (-.010, .02)]
    bl = S.plate('blade', [(x * kx, z0 + z * kz) for x, z in o], .032 * big, voxel=.0056, bevel=.001, wobble=.004, seed=72 + seed, mat=M['steel'])
    half = lambda p: np.maximum(np.interp((p[:, 2] - z0) / kz, [.02, .120, .185, .375], [.012, .066, .060, .002]) * kx, .004)

    def lens(p, n):
        p[:, 1] *= np.interp(np.abs(p[:, 0]) / half(p), [0, .14, .22, 1], [1.45, 1.3, .8, .16])
        return p
    S.deform(bl, lens)
    K.chip(bl, 16, (.012, .028), .5, 73 + seed)
    paint(bl, M['honed'], lambda P: (np.abs(P[:, 0]) / half(P) > .56 + .16 * noise.fbm(P, 26, 2, 74 + seed)).astype(float))      # whetted along both edges
    ob = [sh, bl, K.fuse([S.tube('socket', np.array([(0, 0, top - .12), (0, 0, top), (0, 0, z0 + .08 * kz)]), np.array([.038, .034, .022]) * fat, seg=12, sub=20), S.ball('col', (0, 0, top - .115), (.044 * fat, .044 * fat, .017))], .0056, 'socket', mat=M['iron'])]
    if nails:
        for i, (x, zz, k) in enumerate(((1, .012, .24), (-1, -.036, -.18))):
            d = unit(np.array([x, .10, k]))
            ob.append(S.nail('lug', np.array([0, 0, top + zz]) - d * .100, d, .215, .026, bend=.12, seed=74 + i, mat=M['nail']))
        w = np.linspace(0, 2 * np.pi * 6, 90)
        ob.append(S.tube('bind', np.stack([np.cos(w) * .0345, np.sin(w) * .0345, np.linspace(top - .23, top - .14, 90)], 1), .0090, seg=6, sub=200, mat=M['cord']))
        w = np.linspace(0, 2 * np.pi * 9, 90)
        ob.append(S.tube('grip', np.stack([np.cos(w) * .0290, np.sin(w) * .0290, np.linspace(-.10, .09, 90)], 1), .0078, seg=6, sub=220, mat=M['leather']))
        ob.append(S.tube('butt', [(0, 0, -.965), (0, 0, -.90), (0, 0, -.83)], [.008, .032, .0335], seg=10, sub=12, mat=M['iron']))
        rag = S.cloth('rag', [[(-.024, -.028, top - .19), (.0, -.040, top - .19), (.024, -.028, top - .19)], [(-.036, -.042, top - .24), (0, -.054, top - .24), (.030, -.040, top - .24)], [(-.05, -.046, top - .31), (-.01, -.058, top - .31), (.022, -.040, top - .30)]],
                      res=(36, 30), folds=2, fold_amp=.006, torn=.42, rips=2, thick=.011, seed=76, mat=M['brown'])
        ob.append(K.remesh(rag, .0062))
    return ob


def stump(M, L, seed=5):
    """What came back from a thrown spear: a shaft without its head, the break in long splinters."""
    r = S.rng(80 + seed)
    ob = [S.tube('st', [(0, 0, 0), (.006, -.004, L * .5), (0, 0, L * .84)], [.0245, .0275, .0250], seg=12, sub=50)]
    for i, q in enumerate(np.arange(6) * 1.05):
        d = np.array([math.cos(q), math.sin(q), 0]) * .013
        ob.append(S.tube('sp', [d + (0, 0, L * .78), d * 1.1 + (0, 0, L * .86), d * r.uniform(.8, 1.9) + (0, 0, L * (1.0 if i == 1 else r.uniform(.87, .95)))], [.013, .011, .0035], seg=6, sub=12))
    o = K.fuse(ob, .0056, 'stump', mat=M['shaft'])
    return K.displace(o, .0035, 22, 3, 81 + seed, 'ridged', stretch=(1, 1, .12))


def spares(M):
    """Loops on the bandolier hold a whole spear and a broken one, low across the back; the head comes out behind the right arm, at the height of the shoulder."""
    ob = []
    for (a, b), whole in ((SPARE, True), (STUMP, False)):
        a, b = np.array(a), np.array(b)
        L = np.linalg.norm(b - a)
        z = unit(b - a)
        Q = frame(z, np.array([z[2], 0, -z[0]]))
        if whole:
            big = .80
            k = (L - .02 - .375 * BLADE[1] * big) / (GRIP_UP + GRIP_DOWN)
            q = mg.util.join(spear(M, k, 2, nails=False, fat=.85, big=big), 'spare')
            p = co(q) + (0, 0, GRIP_DOWN * k)
        else:
            q = stump(M, L)
            p = co(q)
        set_co(q, p @ Q.T + a)
        ob.append(q)
    z = unit(np.array(SPARE[1]) - SPARE[0])
    s = frame(z, np.array([z[2], 0, -z[0]]))
    a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
    c = QUIVER + (0, .012, .030)
    for k in (-.09, .20):
        e = c - z * k
        ob.append(S.tube('loop', [e + s[:, 0] * math.cos(q) * .088 + s[:, 1] * math.sin(q) * .044 for q in a], [(.014, .008)] * 16, seg=8, sub=40, closed=True, up=z, mat=M['leather']))
    return ob


def bell(M):
    c = [(-.150, -.150, 1.03), (-.172, -.150, .90), (-.180, -.142, .795)]
    hi = [S.chain('chain', c, .040, .0068, seed=2, mat=M['nail'])]
    b = S.lathe('bell', [(.0, .074), (.020, .072), (.027, .055), (.031, .030), (.044, .006), (.047, 0), (.040, .002)], seg=36, thick=0, mat=M['bell'], loc=(-.180, -.142, .715), rot=(6, 4, 0))
    K.dent(b, 4, (.015, .03), .15, 7)
    hi.append(b)
    lo = [S.tube('c_lo', c, .0135, seg=4, sub=5, section=[(1, 0), (0, 1), (-1, 0), (0, -1)]), S.lathe('b_lo', [(.004, .075), (.026, .060), (.031, .030), (.047, .0), (.02, .004)], seg=8, smooth_profile=False, loc=(-.180, -.142, .715), rot=(6, 4, 0))]
    return hi, tri(mg.util.join(lo, 'bell_lo'))


# --- parts -----------------------------------------------------------------------------------------------------------
def high():
    t = bones()
    M = mats()
    P = mg.Parts()
    P.add('skull', skull(M), 430, bone='head', texel=1.4)
    P.add('jaw', jaw(M), 100, bone='jaw', texel=1.2)
    P.add('helm', helm(M), 600, bone='head', texel=1.35)
    P.add('crown', helm_nails(M), 230, bone='head', texel=1.1)
    P.add('neck', neck(t, M), 70, bone=['neck', 'chest', 'head'], power=6)
    P.add('ribs', ribs(t, M), 500, bone=['chest', 'spine'], power=6, voxel=.011)
    P.add('pelvis', pelvis(t, M), 110, bone='hips', texel=.7)
    ml = mail(M)
    axis = lambda p: np.stack([p[:, 0] * 0, yc(p[:, 2]), p[:, 2]], 1)
    P.add('mail', ml, 0, low=one_sided(ml, 1050, axis), bone=['chest', 'spine', 'hips'], power=4, smooth=3)
    TB = bvh(ml)
    for k, o in surcoat(M, TB).items():
        n, b = {'front': (780, ['chest', 'spine', 'hips', 'surF']), 'back': (840, ['chest', 'spine', 'hips', 'surB']), 'left': (170, ['hips', 'surL']), 'right': (150, ['hips', 'surR'])}[k]
        P.add('sur_' + k, o, n, bone=b, power=4, smooth=3, texel=.95)
    P.add('belt', belt(M), 150, bone=['hips', 'spine'], power=3)
    s, lo = strap(M)
    P.add('strap', s, 0, low=lo, bone=['chest', 'spine'], power=4)
    hi, lo = bell(M)
    P.add('knell', hi, 0, low=lo, bone=['knell'], power=8)
    P.add('spaulder', shoulder(t, M), 330, bone=['clavicle_R', 'upperarm_R'], power=1, texel=1.15)
    for s, m in (('_L', 1), ('_R', -1)):
        o, ax = sleeve(t, m, M)
        P.add('sleeve' + s, o, 0, low=one_sided(o, 230 if m > 0 else 180, ax, .03), bone='upperarm' + s)
        P.add('humerus' + s, humerus(t, m, M), 90, bone='upperarm' + s)
        P.add('fore' + s, forearm(t, m, M), 210 if m < 0 else 190, bone='forearm' + s, texel=1.1)
        P.add('hand' + s, hand(t, m, M), 230, bone='hand' + s, texel=1.1)
        fem, shin, ft = leg(t, m, M)
        P.add('femur' + s, fem, 90, bone='thigh' + s, texel=.8)
        P.add('shin' + s, shin, 230 if m > 0 else 130, bone='shin' + s, texel=.9)
        P.add('foot' + s, ft, 150 if m > 0 else 200, bone=['foot' + s, 'toe' + s], power=5, texel=.85)
    fl, fr = to_fist(t, 1), to_fist(t, -1)
    seat = lambda ob: S.deform(S.place(ob, (0, -HAND_Y, -HAND_Z)), fl)
    P.add('shield', [seat(o) for o in shield(M)], 690, bone='shield', voxel=.0085, texel=.85)
    P.add('shnails', [seat(o) for o in shield_nails(M)], 210, bone='shield', texel=.9)
    a, b = oath(M)
    P.add('oath', seat(a), 70, bone='shield', texel=1.25)
    P.add('seal', seat(b), 40, bone='shield', texel=1.2)
    P.add('spear', [S.deform(o, fr) for o in spear(M)], 420, bone='spear', texel=1.1)
    P.add('spares', spares(M), 230, bone='quiver', texel=.8)
    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] or mg.util.tri_count(p['low']) for p in P), 'bones', len(t))


def bake():
    pack = B.pack
    B.pack = lambda tri, isl, margin=.004, grid=320: pack(tri, isl, margin, 640)     # half the cell size: many small charts waste less
    B.bake(mg.Parts.load(), ID, WORK, size=1024, ao_samples=28, ao_dist=.5, ao_mul=.42, topdown=.2, uv_margin=.0025)


# --- animation -------------------------------------------------------------------------------------------------------
# Weapons lead, hands follow. (side, forward, up) in metres in front of the figure: sp = right fist on the shaft, sd = where the tip points, ov = 1 overhand,
# ss = size of the spear (0.01 = thrown away), dq = 1 the fist is on the spare across his back, wherever that is; shp = handle of the shield, shn = where its face looks, shu = where its upper end points.
# sw, shw = 1 weapon leads .. 0 the arm is posed by its joints and carries it; eR, eL = where the elbows point.
EXTRA = dict(sp=(-.42, .10, 1.00), sd=(-.38, 1, .18), sw=1.0, ov=0.0, ss=1.0, dq=0.0, shp=(.40, .32, .92), shn=(.70, .80, .16), shu=(-.06, 0, 1), shw=1.0, eR=(-.6, -.5, -.6), eL=(.7, -.4, -.6))
UPV = Vector((0, 0, 1))


class Act(A.Clip):
    """Clip with the channels of EXTRA. post(R, clip, frames) runs last. flat: where the wide side of the blade looks while the shaft stands upright."""

    def __init__(self, *a, post=None, flat=None, **k):
        super().__init__(*a, **k)
        self.flat = flat
        base = {b: v for b, v in (k.get('base') or {}).items()}
        full = [(t, {**EXTRA, **base, **p}, e) for t, p, e in self.keys]
        self.x = SimpleNamespace(keys=full, loop=self.loop)
        self.keys = [(t, {b: v for b, v in p.items() if b not in EXTRA}, e) for t, p, e in full]
        self.post = post


def vec(v):
    return Vector((float(v[0]), -float(v[1]), float(v[2])))


def cols(*c):
    return Matrix(c).transposed()


def grab(Rg, P, s, p, axis, w, pole, ov=0.0, bend=58):
    """Fist s closes at point p round something that runs along `axis` (thumb side). Returns (point where the fist really is, its rotation from rest)."""
    up, fo, ha = 'upperarm' + s, 'forearm' + s, 'hand' + s
    old = {b: P[b].copy() for b in (up, fo, ha)}
    g0 = Vector(fist(Rg.t, 1 if s == '_L' else -1))
    h0 = Rg.head[ha]
    a0 = Vector((0, -1, 0))
    R0 = Rg.rest[ha].to_3x3()

    def turn(Q, d):
        q = (Q @ a0).rotation_difference(d)
        if q.angle > math.radians(bend):                               # the shaft lies askew in the fist rather than the wrist breaks
            q = Quaternion(q.axis, math.radians(bend))
        return (q.to_matrix() @ Q).to_quaternion()
    wrist = p.copy()
    for _ in range(5):
        Rg.two_bone(P, up, fo, wrist, pole)
        Q = P[fo].to_3x3() @ Rg.rest[fo].to_3x3().inverted()
        q = turn(Q, axis)
        if ov > .001:
            q = q.slerp(turn(Q, -axis), min(ov, 1.0))
        T = q.to_matrix()
        wrist = p - T @ (g0 - h0)
    M = (T @ R0).to_4x4()
    M.translation = Rg.carry(P, ha).translation
    P[ha] = M
    if w < .999:
        for b in (up, fo, ha):
            q = old[b].to_quaternion().slerp(P[b].to_quaternion(), w)
            P[b] = Matrix.Translation(Rg.carry(P, b).translation) @ q.to_matrix().to_4x4()
    D = P[ha] @ Rg.rest[ha].inverted()
    return D @ g0, D.to_3x3()


def hold(Rg, clip, frames):
    tr = {k: A._Track(clip.x, k, EXTRA[k]) for k in EXTRA}
    N = len(frames) - 1
    lag = clip.overlap * .7 / clip.duration if clip.loop else 0
    edge = None
    A0 = cols(Vector(EDGE), Vector((0, -1, 0)).cross(Vector(EDGE)), Vector((0, -1, 0)))
    S0 = cols(Vector((1, 0, 0)), Vector((0, -1, 0)), Vector((0, 0, 1)))                # normal, right, up of the shield at rest
    for f, P in enumerate(frames):
        t = f / N
        g = lambda k: tr[k](t - lag)
        num = lambda k: float(np.clip(g(k)[0], 0, 9))
        bob = math.sin(2 * math.pi * clip.breathe[1] * t - 1.0) * .004 * clip.breathe[0] if clip.breathe else 0
        d = vec(g('sd')).normalized()
        w = min(num('sw'), 1)
        sp = vec(g('sp')) + UPV * bob
        k = min(num('dq'), 1)
        if k > .001:
            D = P['quiver'] @ Rg.rest['quiver'].inverted()
            a, b = Vector(SPARE[0]), Vector(SPARE[1])
            sp = sp.lerp(D @ a.lerp(b, .66), k)
            d = d.lerp((D.to_3x3() @ (b - a)).normalized(), k).normalized()
        at, Q = grab(Rg, P, '_R', sp, d, w, vec(g('eR')), num('ov'))
        # an upright shaft has no level side: a side carried over from the last frame would not come back to where the loop began
        e = Vector(clip.flat) if clip.flat else d.cross(UPV)
        e = e.normalized() if clip.flat or e.length > .15 else (edge or e.normalized())
        if edge is not None and e.dot(edge) < 0:
            e = -e
        e = (e - d * e.dot(d)).normalized()
        edge = e
        T = cols(e, d.cross(e), d) @ A0.transposed()
        T = Q.to_quaternion().slerp(T.to_quaternion(), w).to_matrix()
        M = (T @ Rg.rest['spear'].to_3x3()).to_4x4() @ Matrix.Scale(max(num('ss'), .01), 4)
        M.translation = at
        P['spear'] = M
        n = vec(g('shn')).normalized()
        u = vec(g('shu'))
        u = (u - n * u.dot(n)).normalized()
        r = n.cross(u)
        w = min(num('shw'), 1)
        at, Q = grab(Rg, P, '_L', vec(g('shp')) + UPV * bob, r, w, vec(g('eL')), bend=75)
        T = cols(n, r, u) @ S0.transposed()
        T = Q.to_quaternion().slerp(T.to_quaternion(), w).to_matrix()
        M = (T @ Rg.rest['shield'].to_3x3()).to_4x4()
        M.translation = at
        P['shield'] = M


_soft = A._springs


def springs(Rg, clip, frames):
    """Replaces A._springs: hands and weapons first, then the cloth, then what comes loose."""
    if not isinstance(clip, Act):
        return _soft(Rg, clip, frames)
    hold(Rg, clip, frames)
    _soft(Rg, clip, frames)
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


STANCE = dict(hips_pos=(-.01, -.03, -.055), hips=(4, -16, 0), spine=(4, -5, 1), chest=(5, -9, 2), neck=(0, 9, 0), head=(-26, 19, 3), jaw=(6, 0, 0),
              foot_L=(.05, .19, 0, 0, 2), foot_R=(-.06, -.19, 0, 0, 38), upperarm_L=(20, 0, -30), forearm_L=(50, 0, 0), upperarm_R=(10, 0, -30), forearm_R=(50, 0, 0))
CLOTH = {'*': dict(stiffness=75, damping=9, gravity=.30, inertia=.55, floor=.04), 'surF': dict(stiffness=80, damping=9.5, gravity=.25, inertia=.45, collide=.10, floor=.04), 'surB': dict(stiffness=60, damping=7.5, gravity=.25, inertia=.65, floor=.04, collide=.09),
         'knell': dict(stiffness=60, damping=2.8, gravity=.9, inertia=.9, floor=.04)}
HEAD, GROUND, RIGHT, LEFT = 'Socket_Head', 'Socket_Ground', 'Socket_RightHand', 'Socket_LeftHand'


def mix(a, b, f):
    """Pose between a and b; channels that one of them does not name stand as in the stance."""
    out = {}
    for k in {**a, **b}:
        d = STANCE.get(k, EXTRA.get(k, 1.0 if k == 'leg_ik' else (0, 0, 0)))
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


def clips():
    out = []

    def clip(name, sec, keys, **k):
        k.setdefault('base', STANCE)
        k.setdefault('springs', CLOTH)
        out.append(Act(name, sec, keys, **k))

    # guard: the weight goes from leg to leg; the skull snaps round at a sound, the jaw chatters, the shaft raps the rim twice
    clip('idle', 3.2, [
        (0, {}),
        (.17, dict(hips_pos=(.035, -.02, -.075), hips=(5, -13, 3), spine=(5, -4, 1), chest=(7, -9, 0), head=(-24, 21, 6), sp=(-.41, .08, .97), sd=(-.36, 1, .14), shp=(.42, .33, .89))),
        (.27, dict(hips_pos=(.035, -.02, -.075), hips=(5, -13, 3), chest=(7, -9, 0), head=(-24, 20, 7), sp=(-.41, .08, .97), sd=(-.36, 1, .14), shp=(.42, .33, .89)), 'hold'),
        (.295, dict(hips_pos=(.03, -.03, -.065), hips=(4, -12, 2), chest=(4, -2, -2), head=(-27, -26, -9), jaw=(16, 0, 0), sp=(-.41, .09, 1.0), sd=(-.39, 1, .20), shp=(.41, .33, .93)), 'snap'),
        (.325, dict(chest=(4, -2, -2), head=(-26, -24, -8), jaw=(2, 0, 0))), (.345, dict(chest=(4, -2, -2), head=(-26, -24, -7), jaw=(13, 0, 0))), (.37, dict(chest=(4, -2, -2), head=(-26, -23, -7), jaw=(3, 0, 0))),
        (.50, dict(hips_pos=(-.03, -.035, -.06), hips=(3, -19, -3), spine=(3, -6, -1), chest=(3, -11, 3), head=(-26, 26, -2), sp=(-.43, .12, 1.03), sd=(-.40, 1, .22), shp=(.39, .33, .95))),
        (.60, dict(hips_pos=(-.03, -.03, -.06), hips=(4, -18, -3), chest=(5, -12, 2), head=(-23, 14, 6), sp=(-.34, .16, 1.10), sd=(.10, 1, .22), shp=(.33, .36, .95), shn=(.60, .85, .14))),
        (.625, dict(hips_pos=(-.03, -.03, -.065), hips=(4, -17, -3), chest=(7, -9, 1), head=(-21, 12, 7), sp=(-.24, .20, 1.10), sd=(.50, 1, .20), shp=(.31, .36, .95), shn=(.55, .88, .14)), 'in'),
        (.66, dict(hips_pos=(-.03, -.03, -.06), hips=(4, -18, -3), chest=(5, -12, 2), head=(-23, 14, 6), sp=(-.33, .17, 1.10), sd=(.30, 1, .28), shp=(.33, .36, .95), shn=(.60, .85, .14)), 'out'),
        (.685, dict(hips_pos=(-.03, -.03, -.065), hips=(4, -17, -3), chest=(7, -9, 1), head=(-21, 12, 7), sp=(-.24, .20, 1.10), sd=(.50, 1, .20), shp=(.31, .36, .95), shn=(.55, .88, .14)), 'in'),
        (.76, dict(hips_pos=(-.02, -.03, -.05), hips=(3, -17, -2), chest=(3, -11, 2), head=(-26, 18, 2), sp=(-.42, .11, 1.02), sd=(-.38, 1, .20), shp=(.39, .33, .94)), 'out')],
        loop=True, overlap=.05, breathe=(1.5, 3), noise=.5, events=[ev('sfx_cue', .30, id='enemy.oathbound.voice', socket=HEAD)])

    # march behind the lid: the spear lies level beside it
    W = {**STANCE, 'foot_L': (0, 0, 0, 0, 3), 'foot_R': (0, 0, 0, 0, 10), 'hips_pos': (0, -.01, -.065), 'hips': (8, -9, 0), 'spine': (4, -3, 0), 'chest': (5, -6, 0), 'neck': (2, 6, 0), 'head': (-29, 12, 0),
         'sp': (-.38, .16, 1.10), 'sd': (.05, 1, .16), 'shp': (.17, .47, .96), 'shn': (.22, 1, .16), 'shu': (-.03, 0, 1)}
    clip('walk', .967, [
        (0, dict(hips_pos=(-.018, -.01, -.075), hips=(9, -20, -4), chest=(5, 8, 5), head=(-29, 11, -4), sp=(-.37, .26, 1.08), sd=(.05, 1, .12), shp=(.19, .43, .95), shn=(.30, 1, .16))),
        (.13, dict(hips_pos=(.030, -.01, -.115), hips=(12, -15, 6), chest=(10, 2, -6), head=(-32, 12, 5), jaw=(12, 0, 0), sp=(-.37, .21, 1.03), shp=(.20, .45, .885), shn=(.28, 1, .12))),
        (.34, dict(hips_pos=(.030, -.01, -.030), hips=(6, -6, 3), chest=(2, -9, -3), head=(-26, 12, 2), sp=(-.38, .12, 1.14), shp=(.17, .48, .995), shn=(.20, 1, .22))),
        (.5, dict(hips_pos=(.014, -.01, -.075), hips=(9, 2, 4), chest=(5, -19, -5), head=(-29, 13, 4), sp=(-.40, .06, 1.08), sd=(.05, 1, .20), shp=(.15, .51, .95), shn=(.14, 1, .16))),
        (.63, dict(hips_pos=(-.030, -.01, -.115), hips=(12, -3, -6), chest=(10, -14, 6), head=(-32, 12, -5), jaw=(12, 0, 0), sp=(-.40, .10, 1.03), shp=(.15, .50, .885), shn=(.16, 1, .12))),
        (.84, dict(hips_pos=(-.030, -.01, -.030), hips=(6, -14, -3), chest=(2, -2, 3), head=(-26, 12, -2), sp=(-.38, .20, 1.14), shp=(.17, .45, .995), shn=(.24, 1, .22)))],
        loop=True, base=W, gait=dict(stride=1.35, lift=.10, duty=.61, width=1.05, heel=34, toe=16), overlap=.05, noise=.3)

    # run: low behind the lid, the spear couched and pumping
    Q = {**W, 'hips_pos': (0, -.04, -.11), 'hips': (19, -8, 0), 'spine': (7, -2, 0), 'chest': (8, -4, 0), 'neck': (0, 5, 0), 'head': (-43, 9, 0), 'sp': (-.40, .12, .98), 'sd': (.10, 1, .10), 'shp': (.28, .46, .95), 'shn': (.55, 1, .24), 'shu': (-.12, .10, 1)}
    clip('run', .533, [
        (0, dict(hips_pos=(-.015, -.04, -.115), hips=(19, -24, -4), chest=(8, 16, 5), head=(-43, 8, -3), sp=(-.38, .30, .96), sd=(.08, 1, .06), shp=(.31, .38, .95))),
        (.17, dict(hips_pos=(.025, -.04, -.165), hips=(24, -14, 5), chest=(12, 6, -5), head=(-49, 9, 4), jaw=(12, 0, 0), sp=(-.39, .20, .90), shp=(.30, .42, .89))),
        (.41, dict(hips_pos=(.015, -.03, -.045), hips=(15, 4, 3), chest=(3, -14, -3), head=(-37, 10, 2), sp=(-.42, .02, 1.03), shp=(.26, .50, 1.00))),
        (.5, dict(hips_pos=(.015, -.04, -.115), hips=(19, 10, 4), chest=(8, -24, -5), head=(-43, 10, 3), sp=(-.43, -.06, .99), sd=(.12, 1, .14), shp=(.25, .53, .95))),
        (.67, dict(hips_pos=(-.025, -.04, -.165), hips=(24, 0, -5), chest=(12, -14, 5), head=(-49, 9, -4), jaw=(12, 0, 0), sp=(-.42, .02, .90), shp=(.26, .50, .89))),
        (.91, dict(hips_pos=(-.015, -.03, -.045), hips=(15, -20, -3), chest=(3, 10, 3), head=(-37, 8, -2), sp=(-.39, .24, 1.03), shp=(.30, .41, 1.00)))],
        loop=True, base=Q, gait=dict(stride=2.3, lift=.22, duty=.38, width=.85, heel=60, toe=14), overlap=.035)

    # spear: over the shoulder, a long hold with the lid as sight, then the whole frame goes after the shaft. The next one comes off the back.
    T = .65 + .08 + .55
    hit = .65 / T
    F = lambda k: k / round(T * 30)                                    # frame -> share of the clip
    up_ = dict(hips_pos=(-.02, -.08, -.03), hips=(0, -24, 0), spine=(-2, -9, -2), chest=(-3, -16, -5), neck=(0, 12, 0), head=(-12, 34, 4), sp=(-.42, .02, 1.42), sd=(.08, 1, .34), ov=.5, shp=(.34, .44, 1.02), shn=(.45, 1, .24), foot_L=(.05, .24, .05, 10, 0), foot_R=(-.08, -.23, 0, 0, 46), eR=(-1, -.3, -.2))
    wind = dict(hips_pos=(-.04, -.15, -.05), hips=(-7, -33, -3), spine=(-9, -13, -5), chest=(-11, -25, -9), neck=(0, 18, 0), head=(-8, 50, 7), jaw=(18, 0, 0), sp=(-.42, -.30, 1.70), sd=(.05, 1, .30), ov=1.0, eR=(-1, .1, -.1),
                shp=(.26, .56, 1.14), shn=(.26, 1, .34), shu=(-.10, 0, 1), foot_L=(.05, .30, .035, 14, 0), foot_R=(-.09, -.26, 0, 0, 52))
    coil = {**wind, 'hips_pos': (-.045, -.21, -.085), 'hips': (-10, -39, -3), 'chest': (-15, -32, -11), 'head': (-8, 60, 8), 'sp': (-.43, -.42, 1.62), 'sd': (.05, 1, .40), 'shp': (.25, .53, 1.18), 'foot_L': (.05, .31, .07, 20, 0)}
    # the arm ends long and level, the chest open, the face up: the whole man points at whom he threw at
    rel = dict(hips_pos=(.02, .19, -.09), hips=(8, 8, 2), spine=(4, 7, 2), chest=(5, 18, 4), neck=(-3, -8, 0), head=(-28, -22, 0), jaw=(28, 0, 0), sp=(-.36, .96, 1.54), sd=(-.05, 1, -.04), ov=1.0, eR=(-1, -.2, -.3),
               shp=(.48, .14, .90), shn=(.42, .78, .46), shu=(-.10, -.15, 1), foot_L=(.05, .46, 0, 0, 0), foot_R=(-.07, -.22, 0, -34, 34))
    over = {**rel, 'hips_pos': (.03, .24, -.13), 'hips': (10, 14, 3), 'spine': (5, 9, 3), 'chest': (6, 24, 6), 'head': (-31, -32, -3), 'jaw': (18, 0, 0), 'sp': (-.42, 1.00, 1.38), 'sd': (-.10, 1, -.35), 'ss': .01, 'shp': (.52, .08, .85), 'foot_R': (-.07, -.20, 0, -42, 30)}
    draw = dict(hips_pos=(-.0, .06, -.06), hips=(3, -10, -2), spine=(0, -8, -3), chest=(-2, -18, -6), neck=(0, 10, 0), head=(-20, 28, 2), jaw=(8, 0, 0), sp=(-.42, -.14, 1.22), sd=(-.80, -.20, .50), ov=0, ss=.01, dq=1.0, eR=(-1, -.5, .1), shp=(.38, .34, .96), shn=(.42, .90, .30),
                foot_L=(.05, .34, 0, 0, 2), foot_R=(-.06, -.18, 0, -8, 36))
    clip('attack1', T, [(0, {}), (.13, up_, 'inout'), (.26, wind, 'out'), (.42, coil, 'inout'), (.455, {**mix(coil, rel, .30), 'sp': (-.44, .02, 1.74), 'sd': (.03, 1, .06), 'foot_L': (.05, .42, .06, 10, 0)}, 'in'), (hit, rel, 'linear'), (hit + .012, {**mix(rel, over, .15), 'ss': .01}, 'linear'), (hit + .028, {**mix(rel, over, .35), 'ss': .01}, 'linear'),
                        (.60, over, 'out'), (.67, {**over, 'hips_pos': (.03, .22, -.12), 'chest': (5, 22, 5), 'sp': (-.44, .92, 1.28), 'jaw': (8, 0, 0)}, 'inout'),
                        # the next spear is there at full size from one frame to the next, along the spare and behind his back
                        (F(30), draw, 'inout'), (F(31), {**draw, 'ss': 1.0}, 'linear'), (.90, {**mix(draw, STANCE, .5), 'ss': 1.0, 'dq': 0.0, 'sp': (-.50, .02, 1.24), 'sd': (-.85, .62, .36), 'foot_L': (.05, .28, .04, 6, 2)}, 'inout'), (1, {}, 'out')],
         overlap=.016, events=attack_events(.65, .08, .55, ev('sfx_cue', .02, id='enemy.oathbound.windup', socket=HEAD), ev('sfx_cue', hit - .012, id='enemy.oathbound.attack', socket=RIGHT), ev('vfx_spawn', hit, id='hitspark', socket=RIGHT), ev('footstep', hit, socket=GROUND), ev('footstep', .92, socket=GROUND)))

    # stab: ducks behind the lid with the spear drawn far back, then drops the lid to his hip, face up, and lunges past it
    T = .35 + .08 + .45
    hit = .35 / T
    duck = dict(hips_pos=(-.02, -.19, -.17), hips=(10, -36, 0), spine=(4, -10, 0), chest=(6, -20, -2), neck=(0, 18, 0), head=(-20, 46, 4), jaw=(0, 0, 0), sp=(-.40, -.40, 1.00), sd=(.09, 1, .08), eR=(-.5, -1, .2), shp=(.16, .40, .90), shn=(.12, 1, .22), foot_L=(.04, .20, .02, 8, 0), foot_R=(-.08, -.30, 0, 0, 48))
    duck2 = {**duck, 'hips_pos': (-.025, -.24, -.20), 'hips': (11, -41, 0), 'chest': (7, -25, -3), 'sp': (-.41, -.49, .98), 'head': (-22, 55, 4), 'foot_L': (.04, .20, .05, 14, 0)}
    lunge = dict(hips_pos=(.02, .30, -.19), hips=(11, 13, 2), spine=(5, 7, 2), chest=(5, 21, 4), neck=(-3, -10, 0), head=(-32, -28, 0), jaw=(28, 0, 0), sp=(-.24, 1.00, 1.10), sd=(-.17, 1, -.14), eR=(-1, -.3, -.4), shp=(.45, .22, .84), shn=(.50, .74, .46), shu=(-.10, -.40, 1),
                 foot_L=(.04, .60, 0, 0, 0), foot_R=(-.07, -.30, 0, -36, 34))
    deep = {**lunge, 'hips_pos': (.03, .35, -.23), 'hips': (13, 17, 3), 'chest': (6, 25, 5), 'sp': (-.22, 1.09, 1.03), 'sd': (-.18, 1, -.18), 'shp': (.47, .19, .82)}
    clip('attack2', T, [(0, {}), (.17, duck, 'out3'), (.31, duck2, 'inout'), (.35, {**mix(duck2, lunge, .35), 'foot_L': (.04, .42, .09, 8, 0)}, 'in'), (hit, lunge, 'linear'), (.47, deep, 'out'), (.56, {**deep, 'hips_pos': (.03, .33, -.23), 'sp': (-.23, 1.06, 1.04)}, 'inout'),
                        (.72, {**mix(deep, STANCE, .55), 'sp': (-.42, .14, 1.02), 'foot_L': (.045, .40, .05, 4, 2), 'jaw': (6, 0, 0)}, 'inout'), (.86, {**mix(deep, STANCE, .9), 'foot_L': (.05, .20, 0, 0, 2)}, 'inout'), (1, {}, 'inout')],
         overlap=.014, events=attack_events(.35, .08, .45, ev('sfx_cue', .02, id='enemy.oathbound.windup', socket=HEAD), ev('sfx_cue', hit - .02, id='enemy.oathbound.attack', socket=RIGHT), ev('vfx_spawn', hit, id='hitspark', socket=RIGHT), ev('footstep', hit, socket=GROUND)))

    rec = dict(hips_pos=(-.02, -.17, -.09), hips=(-9, -8, 5), spine=(-11, -4, 5), chest=(-19, -6, 10), neck=(-8, 0, 0), head=(14, -20, -18), jaw=(34, 0, 0), sp=(-.50, .02, 1.12), sd=(-.35, 1, .75), shp=(.34, .30, 1.10), shn=(.55, .9, .55), foot_L=(.05, .15, .03, 14, 4), foot_R=(-.07, -.27, 0, 0, 40))
    clip('hit', .3, [(0, mix(STANCE, rec, .35)), (.22, rec, 'out3'), (.5, {**mix(rec, STANCE, .25), 'chest': (-7, -14, 5), 'jaw': (6, 0, 0)}), (1, {}, 'inout')], overlap=.012)

    # stunned: hangs on his planted spear, the lid scrapes along the ground, skull and jaw roll
    Z = {**STANCE, 'hips_pos': (-.03, .02, -.11), 'hips': (10, 0, 0), 'spine': (8, 0, 0), 'chest': (10, 0, 0), 'neck': (12, 0, 0), 'head': (14, 0, 0), 'jaw': (26, 0, 0), 'sp': (-.34, .36, 1.00), 'sd': (.02, .06, 1), 'eR': (-1, -.2, -.6), 'shp': (.46, .14, .755), 'shn': (.95, .45, .22), 'foot_L': (.08, .10, 0, 0, 8), 'foot_R': (-.07, -.14, 0, 0, 24)}
    clip('stun', 1.4, [(0, dict(hips_pos=(.05, .01, -.10), hips=(8, 8, 8), chest=(8, 9, 11), head=(8, 12, 26), jaw=(20, 0, 0), sp=(-.33, .36, 1.00), sd=(.10, .05, 1), shp=(.50, .14, .755))), (.25, dict(hips_pos=(.0, .08, -.14), hips=(17, 0, 0), chest=(17, 0, 0), head=(20, 0, 2), jaw=(34, 0, 0), sd=(.02, .16, 1), shp=(.46, .19, .755))),
                       (.5, dict(hips_pos=(-.08, .0, -.10), hips=(8, -8, -7), chest=(8, -10, -10), head=(6, -14, -28), jaw=(22, 0, 0), sd=(-.07, .05, 1), shp=(.42, .14, .755))), (.75, dict(hips_pos=(-.02, -.06, -.08), hips=(0, 0, 0), chest=(-2, 0, 0), head=(-10, 0, -4), jaw=(38, 0, 0), sd=(.02, -.06, 1), shp=(.46, .10, .755)))],
         loop=True, base=Z, overlap=.10, noise=.5, flat=(-1, 0, 0))

    # the oath breaks: joints let go from the bottom up, mail and lid come down on the heap, the helmet rolls away
    clip('death', .75, [(0, mix(STANCE, rec, .5)), (.09, {**rec, 'leg_ik': .8}, 'out'), (.24, dict(hips_pos=(.02, -.10, -.42), hips=(-10, -10, 8), spine=(4, 0, 8), chest=(10, -6, 14), head=(20, -10, -10), jaw=(40, 0, 0), sw=.3, shw=.5, leg_ik=0, thigh_L=(50, 0, 14), shin_L=(80, 0, 0), thigh_R=(44, 0, 20), shin_R=(90, 0, 0)), 'in'),
                        (.44, HEAP, 'in'), (.55, {**HEAP, 'hips_pos': (.0, -.10, -.775), 'chest': (0, 10, 6)}, 'out'), (.66, HEAP, 'in'), (1, HEAP)],
         overlap=.0, post=crumble, springs=LIMP, events=[ev('sfx_cue', .02, id='enemy.oathbound.death', socket=HEAD), ev('footstep', .44, socket=GROUND), ev('footstep', .60, socket=GROUND)])

    # struck off his feet, and the lid closes over him
    fly_ = dict(hips_pos=(.02, .10, -.25), hips=(-44, -8, 4), spine=(-8, 0, 0), chest=(-12, -6, 0), neck=(4, 0, 0), head=(24, 0, 0), jaw=(40, 0, 0), sp=(-.62, .34, 1.05), sd=(-.8, .4, .5), shp=(.22, .42, 1.12), shn=(.1, .7, .8), leg_ik=0, thigh_L=(40, 0, 8), shin_L=(30, 0, 0), thigh_R=(22, 0, 12), shin_R=(56, 0, 0))
    clip('death2', .75, [(0, mix(STANCE, rec, .5)), (.10, {**rec, 'leg_ik': 1}, 'out'), (.26, fly_, 'linear'), (.44, SUPINE, 'in'), (.55, {**SUPINE, 'hips': (-80, -6, 3), 'thigh_L': (26, 8, 14), 'thigh_R': (30, 8, 18), 'chest': (4, 0, 4), 'jaw': (44, 0, 0)}, 'out'), (.70, SUPINE, 'in'), (1, SUPINE)],
         overlap=.0, post=close_lid, springs=LIMP, events=[ev('sfx_cue', .02, id='enemy.oathbound.death', socket=HEAD), ev('footstep', .44, socket=GROUND), ev('footstep', .62, socket=GROUND)])

    # the lid lifts out of the ground, the spear comes up beside it, and he stands up underneath
    def at(z, **k):
        return {**STANCE, 'hips_pos': (0, 0, z), 'hips': (6, 0, 0), 'spine': (4, 0, 0), 'chest': (0, 0, 0), 'head': (-22, 0, 0), 'neck': (0, 0, 0), 'foot_L': (0, 0, z, 0, 4), 'foot_R': (0, 0, z, 0, 8), 'sp': (-.40, .10, z + 1.35), 'sd': (-.06, .04, 1), 'eL': (1, -.2, -.3), **k}
    flat = dict(shn=(0, .02, 1), shu=(0, 1, 0))
    clip('spawn', .9, [(0, at(-2.30, shp=(.04, .06, -.30), **flat)), (.14, at(-2.02, shp=(.04, .06, .02), **flat), 'out'), (.24, at(-1.90, shp=(.05, .08, .10), shn=(.04, .06, 1), shu=(0, 1, 0)), 'inout'),
                       (.46, at(-.92, shp=(.08, .12, 1.02), shn=(.10, .22, 1), shu=(0, 1, -.1), jaw=(20, 0, 0), sp=(-.42, .10, .62)), 'inout'), (.62, at(-.30, shp=(.26, .30, 1.42), shn=(.35, .7, .7), shu=(0, .5, .8), jaw=(34, 0, 0), sp=(-.44, .12, 1.02), head=(-30, 0, 0)), 'inout'),
                       (.76, {**STANCE, 'hips_pos': (0, .0, -.20), 'hips': (16, -4, 0), 'chest': (10, 2, 0), 'head': (-34, 6, 0), 'shp': (.36, .40, 1.00), 'shn': (.55, 1, .30), 'sp': (-.44, .16, 1.16), 'sd': (-.02, .5, .9), 'jaw': (12, 0, 0)}, 'inout'), (.86, {**STANCE, 'hips_pos': (0, -.04, -.01), 'chest': (-3, -8, 2), 'head': (-20, 14, -6), 'jaw': (22, 0, 0)}, 'out'), (1, {}, 'inout')],
         overlap=.012, springs={k: {**v, 'floor': -9, 'inertia': v['inertia'] * .2, 'collide': 0} for k, v in CLOTH.items()},
         events=[ev('sfx_cue', .02, id='enemy.emerge', socket=GROUND), ev('vfx_spawn', .08, id='gravespawn', socket=GROUND), ev('sfx_cue', .80, id='enemy.oathbound.voice', socket=HEAD), ev('footstep', .76, socket=GROUND)])
    return out


# --- deaths ----------------------------------------------------------------------------------------------------------
LIMP = {**CLOTH, '*': dict(stiffness=55, damping=9, gravity=.45, inertia=.4, floor=.02), 'surF': dict(stiffness=55, damping=9, gravity=.5, inertia=.3, floor=.10), 'surB': dict(stiffness=55, damping=9, gravity=.5, inertia=.3, floor=.02)}
HEAP = dict(hips_pos=(.0, -.12, -.80), hips=(-74, -16, 10), spine=(-6, 0, 6), chest=(-6, 8, 8), neck=(0, 0, 0), head=(0, 0, 0), jaw=(30, 0, 0), sw=0, shw=0, leg_ik=0, thigh_L=(20, 0, 20), shin_L=(20, 0, 0), thigh_R=(10, 0, 26), shin_R=(30, 0, 0), upperarm_L=(20, 0, 10), upperarm_R=(10, 0, 20), forearm_L=(20, 0, 0), forearm_R=(20, 0, 0))
SUPINE = dict(hips_pos=(.02, .16, -.80), hips=(-87, -6, 3), spine=(0, 0, 2), chest=(0, 0, 4), neck=(4, 0, 0), head=(6, 30, 6), jaw=(34, 0, 0), sw=0, shw=0, leg_ik=0, thigh_L=(4, 20, 16), shin_L=(8, 0, 0), thigh_R=(16, 30, 20), shin_R=(40, 0, 0), foot_L=(0, 0, 0), foot_R=(0, 0, 0),
              upperarm_L=(-12, 0, 24), forearm_L=(26, 0, 0), upperarm_R=(-12, 0, 10), forearm_R=(18, 0, 0))
SKIN = None                                                            # set by rig(): vertices per bone, for things that must lie on the floor


def rest_axis(Rg, b):
    """Long axis and a side of the thing on bone b in the rest pose."""
    d = Rg.dir[b]
    s = LEFTV if abs(d.x) < .8 else Vector((0, -1, 0))
    return d, (s - d * s.dot(d)).normalized()


LEFTV = Vector((1, 0, 0))


def lay(Rg, frames, b, t0, t1, at, axis, roll=0.0, lift=0.0, hop=.06, spin=0.0, bounce=.3, side=(0, 0, 1)):
    """Bone b comes off at t0, and at t1 it lies with its middle at `at` (side, forward), its axis along `axis` (side, forward, up), turned by `roll` about it.
    lift: how high above the floor (on top of other things). Children go with it."""
    N = len(frames) - 1
    pts = SKIN.of(b)
    c0 = Vector((pts.min(0) + pts.max(0)) / 2)
    d0, s0 = rest_axis(Rg, b)
    d1 = vec(axis).normalized()
    s1 = vec(side)
    s1 = s1 - d1 * s1.dot(d1)
    s1 = s1.normalized() if s1.length > .05 else d1.orthogonal().normalized()
    s1 = Quaternion(d1, math.radians(roll)) @ s1
    Q1 = cols(d1, s1, d1.cross(s1)) @ cols(d0, s0, d0.cross(s0)).transposed()
    low = float(((pts - np.array(c0)) @ np.array(Q1).T)[:, 2].min())
    c1 = Vector((at[0], -at[1], -low + .004 + lift))
    q1 = Q1.to_quaternion()
    kids = [k for k in Rg.order if k != b and b in lineage(Rg, k)]
    i0 = int(round(t0 * N))
    D0 = frames[i0][b] @ Rg.rest[b].inverted()
    q0, p0 = D0.to_quaternion(), D0 @ c0
    if q0.dot(q1) < 0:
        q1.negate()
    for f, P in enumerate(frames):
        t = f / N
        if f <= i0:
            continue
        s = min((t - t0) / (t1 - t0), 1)
        c = p0.lerp(c1, 1 - (1 - s) ** 1.3)
        c.z = p0.z + (c1.z - p0.z) * s ** 1.8 + hop * 4 * s * (1 - s)
        q = q0.slerp(q1, s ** 1.15)
        if s < 1 and spin:
            q = Quaternion((q1 @ d0), math.radians(spin) * (1 - s) * min(1, s * 4)) @ q
        if t > t1 and bounce:
            u = (t - t1) / max(.30 * (1 - t1) + .06, 1e-6)
            if u < 1:
                c.z += bounce * .10 * 4 * u * (1 - u)
                q = Quaternion(d1.cross(UPV).normalized() if abs(d1.z) < .9 else LEFTV, math.radians(16 * bounce) * math.sin(math.pi * u)) @ q
        M = q.to_matrix().to_4x4()
        M.translation = c - q.to_matrix() @ c0
        P[b] = M @ Rg.rest[b]
        for k in kids:
            P[k] = Rg.carry(P, k)


def lineage(Rg, b):
    out = []
    while Rg.t[b]['parent']:
        b = Rg.t[b]['parent']
        out.append(b)
    return out


def ground_body(Rg, frames, parts, t0, t1, sink=.006):
    """The torso lies exactly on the floor at the end: every bone moves by its lowest point."""
    z = SKIN.low(frames[-1], parts)
    for f, P in enumerate(frames):
        k = float(sm(t0, t1, f / (len(frames) - 1))) * (-sink - z)
        for b in P:
            P[b].translation.z += k


def settle(Rg, frames, b, t0, t1):
    """Limb b sinks about its joint until it, or what hangs on it, touches the floor."""
    kids = [k for k in Rg.order if k not in ('shield', 'spear') and (k == b or b in lineage(Rg, k))]
    own = np.nonzero(sum(SKIN.w[k] for k in kids if k in SKIN.w) > .5)[0]
    P = frames[-1]
    o = P[b].translation.copy()
    far = sum((P[k].translation for k in kids), Vector()) / len(kids) if len(kids) > 1 else P[b] @ Vector((0, .2, 0))
    d = far - o
    ax = Vector((d.x, d.y, 0)).cross(UPV)
    if ax.length < .02 or not len(own):
        return
    ax.normalize()
    v = SKIN.verts(P)[own] - np.array(o)
    low = lambda a: float((v @ np.array(Quaternion(ax, a).to_matrix()).T)[:, 2].min()) + o.z
    if low(0) <= .003:
        return
    a = next((-math.radians(x) for x in np.arange(0, 70, .5) if low(-math.radians(x)) <= .003), 0)
    for f, P in enumerate(frames):
        k = float(sm(t0, t1, f / (len(frames) - 1)))
        if k <= 0:
            continue
        o = P[b].translation.copy()
        M = Matrix.Translation(o) @ Quaternion(ax, a * k).to_matrix().to_4x4() @ Matrix.Translation(-o)
        for c in kids:
            P[c] = M @ P[c]


def press(Rg, frames, chain, heights, t0, t1):
    """Cloth that lies under something: the end of each bone of the chain comes down to its height."""
    for b, h in zip([k for k in Rg.order if k.startswith(chain)], heights):
        for f, P in enumerate(frames):
            k = float(sm(t0, t1, f / (len(frames) - 1)))
            o = P[b].translation.copy()
            d = P[b].to_3x3() @ Vector((0, 1, 0))
            ax = Vector((d.x, d.y, 0)).cross(UPV)
            L = (Rg.tail[b] - Rg.head[b]).length
            a = math.asin(max(-1, min(1, (h - o.z) / L))) - math.asin(max(-1, min(1, d.normalized().z)))
            if k <= 0 or a >= 0 or ax.length < .02:
                continue
            M = Matrix.Translation(o) @ Quaternion(ax.normalized(), a * k).to_matrix().to_4x4() @ Matrix.Translation(-o)
            for c in Rg.order:
                if c == b or b in lineage(Rg, c):
                    P[c] = M @ P[c]


def keep_up(Rg, frames, b, t0=0.0):
    """A stiff thing on bone b is lifted when it would go through the floor."""
    pts = np.column_stack([SKIN.of(b), np.ones(len(SKIN.of(b)))])
    inv = np.array(Rg.rest[b].inverted())
    for f, P in enumerate(frames):
        low = float((pts @ (np.array(P[b]) @ inv).T)[:, 2].min())
        if low < 0 and f / (len(frames) - 1) >= t0:
            P[b].translation.z -= low


TRUNK = ('ribs', 'mail', 'pelvis')


def crumble(Rg, clip, frames):
    ground_body(Rg, frames, TRUNK, .2, .44)
    lay(Rg, frames, 'thigh_L', .10, .40, (.34, .42), (.75, .60, 0), 20)
    lay(Rg, frames, 'thigh_R', .10, .38, (-.30, .46), (-.35, .9, 0), -30)
    lay(Rg, frames, 'shin_L', .14, .46, (.62, .70), (.2, -.95, 0), 80, spin=160)
    lay(Rg, frames, 'shin_R', .12, .44, (-.06, .84), (.85, .4, 0), 0, spin=-120)
    lay(Rg, frames, 'foot_L', .16, .48, (.30, .98), (-.6, .8, -.1), 0)
    lay(Rg, frames, 'foot_R', .15, .46, (-.50, .86), (-.9, .3, -.1), 60)
    lay(Rg, frames, 'quiver', .10, .42, (-.18, -.62), (-.85, -.5, 0), 0, hop=.02)
    lay(Rg, frames, 'upperarm_R', .12, .46, (-.56, .02), (-.7, .7, 0), 0, hop=.10)
    lay(Rg, frames, 'forearm_R', .16, .52, (-.80, .42), (.25, .95, 0), 40, spin=200, hop=.14)
    lay(Rg, frames, 'hand_R', .16, .56, (-.98, .12), (-.4, -.9, 0), 0, spin=260, hop=.16)
    lay(Rg, frames, 'upperarm_L', .12, .44, (.46, -.12), (.9, -.2, 0), 0, hop=.10)
    lay(Rg, frames, 'forearm_L', .14, .50, (.80, .06), (.5, .85, 0), 0, spin=-180, hop=.12)
    lay(Rg, frames, 'hand_L', .14, .54, (.98, -.24), (.6, -.7, 0), 0, spin=200, hop=.16)
    lay(Rg, frames, 'head', .14, .56, (.40, -.74), (-.5, -.8, .15), 62, lift=-.05, spin=220, hop=.20)
    lay(Rg, frames, 'jaw', .18, .50, (.10, -.86), (.8, .4, 0), 0, spin=200, hop=.22)
    lay(Rg, frames, 'shield', .12, .54, (.46, .16), (.50, -.86, .16), -6, lift=.05, hop=.14, bounce=.5)
    lay(Rg, frames, 'spear', .12, .58, (-.36, .10), (.34, .94, .0), 0, hop=.16, bounce=.5)


def close_lid(Rg, clip, frames):
    ground_body(Rg, frames, TRUNK, .2, .44, .07)                       # the wide hem of the mail folds under him
    for s in ('_L', '_R'):
        for b in ('upperarm', 'forearm', 'hand', 'thigh', 'shin'):
            settle(Rg, frames, b + s, .22, .46)
    press(Rg, frames, 'surF', (.22, .15, .10), .3, .5)
    keep_up(Rg, frames, 'quiver')
    lay(Rg, frames, 'head', .30, .58, (.10, -.80), (.25, -.9, .10), 66, lift=-.05, spin=90, hop=.06)
    lay(Rg, frames, 'shield', .14, .60, (.05, .04), (.24, -.95, .06), 4, lift=.30, hop=.46, bounce=.55)
    lay(Rg, frames, 'spear', .14, .56, (-.52, -.02), (-.10, .99, 0), 0, hop=.10, spin=60)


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

    def of(self, b):
        return self.p[self.w[b] > .6][:, :3]

    def verts(self, P):
        out = np.zeros((len(self.p), 3))
        for n, w in self.w.items():
            i = np.nonzero(w)[0]
            if len(i):
                M = np.array(P[n]) @ self.rest[n]
                out[i] += (self.p[i] @ M[:3].T) * w[i, None]
        return out

    def low(self, P, parts):
        return float(self.verts(P)[np.isin(self.part, [self.names.index(n) for n in parts]), 2].min())


def write_checked(arm, lo, cl):
    sk, Rg = SKIN, A.Rig(arm)
    for c in cl:
        fr = A.solve(Rg, c)
        q = [sk.verts(P) for P in fr]
        z = np.array([v[:, 2].min() for v in q])
        if c.loop:
            mg.log(f'{c.name}: first and last frame differ by {np.linalg.norm(q[0] - q[-1], axis=1).max() * 1000:.1f} mm')
        if c.name in ('death', 'death2'):
            v = q[-1]
            far = np.linalg.norm(v[:, :2], axis=1)
            R_ = np.array([np.linalg.norm(x[:, :2], axis=1).max() for x in q])
            mg.log(c.name, 'on the way: reach', R_.max().round(2), sk.names[sk.part[int(np.linalg.norm(q[int(R_.argmax())][:, :2], axis=1).argmax())]], 'body', max(np.linalg.norm(x[~np.isin(sk.part, [sk.names.index('spear')]), :2], axis=1).max() for x in q).round(2), 'at', round(float(R_.argmax() / (len(q) - 1)), 2), 'lowest', z.min().round(2), 'at', round(float(z.argmin() / (len(q) - 1)), 2), 'per frame', [(round(float(a), 2), sk.names[sk.part[int(x[:, 2].argmin())]]) for a, x in zip(z, q) if a < -.03])
            mg.log(c.name, 'middle: top of', {n: round(float(v[(sk.part == i) & (np.abs(v[:, 1]) < .5), 2].max()), 2) for i, n in enumerate(sk.names) if n in ('mail', 'sur_front', 'strap', 'spaulder')})
            mg.log(c.name, 'rests: top', round(float(v[:, 2].max()), 2), 'reach', round(float(far.max()), 2), sk.names[sk.part[int(far.argmax())]], 'low', {n: round(float(v[sk.part == i, 2].min()), 2) for i, n in enumerate(sk.names) if v[sk.part == i, 2].min() < -.03 or v[sk.part == i, 2].min() > .12})
        elif c.name != 'spawn':
            k = int(z.argmin())
            mg.log(f'{c.name}: lowest point {z.min():.3f} ({sk.names[sk.part[int(q[k][:, 2].argmin())]]} at {k / (len(fr) - 1):.2f}) .. {z.max():.3f}')
        if c.gait:
            foot_report(sk, c, q)
        write(arm, c, fr)
    A.rest(arm)
    return cl


def foot_report(sk, c, q):
    """Planted feet of a gait: speed of the sole against the ground that passes under it."""
    v, out = c.stride / c.duration, []
    for s in 'LR':
        i = np.nonzero((sk.part == sk.names.index('foot_' + s)) & (sk.p[:, 2] < .03))[0]
        a = np.array([x[i] for x in q])
        on = (a[1:, :, 2] < .02) & (a[:-1, :, 2] < .02)
        slip = np.linalg.norm((np.diff(a, axis=0) * 30 - (0, v, 0))[..., :2], axis=2)
        out.append(f"{s}: down {int(on.any(1).sum())}/{len(q) - 1} frames, slip mean {slip[on].mean() if on.any() else 9:.2f}")
    mg.log(f'{c.name}: ground {v:.2f} m/s;', '; '.join(out))


def rig():
    global SKIN
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    R.bind(lo, arm)
    t = R.table(arm)
    d = {m: unit(R.J(t, 'hand' + s, 1) - R.J(t, 'hand' + s)) for m, s in ((1, '_L'), (-1, '_R'))}
    R.sockets(arm, right=dict(loc=fist(t, -1), along=(0, -1, 0), edge=d[-1]), left=dict(loc=fist(t, 1), along=(0, -1, 0), edge=d[1]), head=HC + (0, 0, .12))
    SKIN = Skin(arm, lo)
    cl = write_checked(arm, lo, clips())
    OUT.mkdir(parents=True, exist_ok=True)
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=1.9, max_tris=9500, events_path=OUT / 'anim-events.json')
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


def pose(arm, name, f):
    """Channels that a clip does not key must not keep the values of the clip before it."""
    for b in arm.pose.bones:
        b.matrix_basis.identity()
    V._pose(arm, name, f)


def four(snap, name, views=((25, -60, 180, 115), (15, -50, 65, 160))):
    """Game camera from four sides, and the upper body from close by."""
    rows = []
    for tag, h, yaws, step, at, pitch, view in (('far', 760, views[0], 1.32, .92, V.PITCH, 2.5), ('near', 640, views[1], 1.02, 1.42, 26, 1.36)):
        sc = V._scene(tag, 1600, h)
        V._rig_lights(sc)
        V._ground(sc)
        for i, y in enumerate(yaws):
            V._put(sc, snap, (i - 1.5) * step * (1 if tag == 'far' else .84), y)
        V._camera(sc, (0, 0, at), pitch=pitch, ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / name)


def look():
    """`-- look clip 0.4` shows another pose than the guard."""
    a = mg.util.args()
    name, f = (a[a.index('look') + 1], float(a[a.index('look') + 2])) if len(a) > a.index('look') + 2 else ('idle', 0)
    on_cpu(12)
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    pose(arm, name, f)
    four(V._snap(ms), f'look{"" if name == "idle" and not f else "_" + name}.png')


def sculpt():
    """The high mesh with its materials, in the rest pose."""
    bpy.ops.wm.open_mainfile(filepath=str(WORK / 'high.blend'))
    obs = [p['high'] for p in mg.Parts.load()]
    for o in obs:
        set_attr(o, 'mg_pos', co(o))
        set_attr(o, 'mg_ao', np.ones(len(o.data.vertices)))
    on_cpu(8)
    four([(o.data, o.matrix_world.copy()) for o in obs], 'sculpt.png', ((20, -70, 180, 90), (15, -40, 90, 180)))


PHASES = dict(attack1=[.06, .13, .26, .42, .47, .508, .545, .61, .69, .76, .80, .84, .88, .94, 1], attack2=[.06, .17, .31, .35, .398, .47, .56, .66, .76, .9], hit=[.1, .24, .5, .75, .9], death=[.08, .16, .24, .32, .40, .48, .56, .66, .8, 1],
              death2=[.08, .16, .24, .32, .40, .48, .56, .66, .8, 1], spawn=[.05, .14, .24, .34, .42, .50, .60, .70, .80, .90], run=[i / 10 for i in range(10)], walk=[i / 10 for i in range(10)], stun=[i / 5 for i in range(5)], idle=[0, .17, .30, .5, .625])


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
            pose(arm, c, f)
            x = (i - (cols - 1) / 2) * view * w / h
            V._put(sc, V._snap(ms), x, yaw)
            V._label(sc, f'{c} {f:g}', Vector((x - view * .38, 0, .8)) + Vector((0, math.sin(p), math.cos(p))) * view * .42 + Vector((0, -math.cos(p), math.sin(p))) * 5, view * .05, V.PITCH)
        V._camera(sc, (0, 0, .8), ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / f'strip_{"_".join(want[:4])}{"" if yaw == 35 else f"_{yaw:g}"}.png')


if __name__ == '__main__':
    REVIEW = dict(preview=preview, poses=poses, look=look, sculpt=sculpt)
    asked = [REVIEW[a] for a in mg.util.args() if a in REVIEW]
    for fn in asked:                                                   # they read the finished files
        fn()
    if not asked:
        mg.run(dict(high=high, bake=bake, rig=rig), WORK)
