"""Osmund, the Drowned Cantor: a swollen choir master carried by two crutch arms with bell hammers, a cracked bronze bell where his chest was.

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/cantor.py --"
$BL high; $BL low; $BL maps; $BL rig            rebuild the asset, one job per stage (`-- high low maps rig` in one job on a quiet machine)
$BL peek | look | poses attack1 walk yaw=-35    reviews on the CPU: high mesh, finished file, strips of clips

He is modelled at 1 : 2.5 (one model unit = 2.5 m), where the sizes in the toolkit fit, and scaled up when he is rigged. Clips: cantor_anim.py.
"""
import json
import math
import pathlib
import sys
import traceback

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smooth_field, smoothstep as sm, unit  # noqa: E402

ID = 'cantor'
WORK = mg.ROOT / 'artifacts/art/cantor'
OUT = mg.ROOT / 'public/assets/characters/cantor'
UNIT = 2.5                                                     # metres per model unit
EMIT = .32                                                     # crack; the game multiplies by .35 .. 1.65 (phase) and adds up to 4 in a windup
SIDES = (('L', 1), ('R', -1))
TEXTURE = 2048


# --- skeleton --------------------------------------------------------------------------------------------------------
SKIRT = dict(FL=32, FR=-32, SL=88, SR=-88, BL=142, BR=-142, B=180)      # chain -> degrees from the front, + = his left
SZ = np.array([0, .12, .35, .65, .92, 1.12])
SY = np.array([.12, .10, .08, .06, .06, .08])
SX = np.array([.76, .70, .61, .52, .45, .41])
SD = np.array([.76, .69, .60, .50, .43, .37])


def on_skirt(z, deg, off=0.0):
    cy, rx, ry = (np.interp(z, SZ, a) for a in (SY, SX, SD))
    a = np.radians(np.asarray(deg, float))
    return np.stack([np.sin(a) * (rx + off), cy - np.cos(a) * (ry + off), np.broadcast_to(np.asarray(z, float), a.shape) + 0.0], -1)


# back of the cope: half width, y at the sides, y in the middle, z at the sides, z in the middle
COPE = [(.50, -.05, .20, 2.15, 2.31), (.68, .16, .52, 2.00, 2.08), (.67, .36, .68, 1.52, 1.52), (.69, .48, .82, 1.02, .98), (.77, .62, .98, .58, .50), (.86, .74, 1.14, .24, .10)]


def on_cope(row, u, off=0.0):
    """row 0 (shoulders) .. 5 (hem), u -1 (right edge) .. 1 (left edge)."""
    w, y0, y1, z0, z1 = (np.interp(row, range(6), [c[i] for c in COPE]) for i in range(5))
    a = np.radians(np.asarray(u, float) * 90)
    return np.stack([np.sin(a) * (w + off), y0 + (y1 + off - y0) * np.cos(a), z0 + (z1 - z0) * np.cos(a)], -1)


# the bell hangs from BT, its mouth looks down and forward
BT, BM = np.array([0, -.22, 1.93]), np.array([0, -.47, 1.18])
BZ = unit(BT - BM)
BX = np.array([1.0, 0, 0])
BY = np.cross(BZ, BX)
BELL_OUT = [(.02, .0), (.10, .0), (.195, -.02), (.245, -.07), (.264, -.15), (.277, -.30), (.302, -.45), (.348, -.58), (.410, -.69), (.452, -.755), (.446, -.79)]
BELL_IN = [(.405, -.785), (.362, -.70), (.308, -.58), (.262, -.45), (.236, -.30), (.222, -.15), (.18, -.09), (.02, -.07)]


def bell_r(z):
    o = np.array(BELL_OUT)[::-1]
    return np.interp(z, o[:, 1], o[:, 0])


def bw(p):
    """Bell space (z down its axis from the crown, -y = front) to model space."""
    p = np.asarray(p, float)
    return BT + p[..., :1] * BX + p[..., 1:2] * BY + p[..., 2:3] * BZ


def on_bell(deg, z, off=0.0):
    a, r = np.radians(np.asarray(deg, float)), bell_r(np.asarray(z, float)) + off
    return bw(np.stack([np.sin(a) * r, -np.cos(a) * r, np.asarray(z, float) + 0 * a], -1))


HAMMER = np.array([1.41, -.14, .295])                          # middle of the left hammer head in the rest pose


def bones():
    t = {}
    b = lambda n, p, a, z: R.add_bone(t, n, p, a, z)
    b('root', None, (0, 0, 0), (0, 0, .25))
    b('hips', 'root', (0, .10, .90), (0, .10, 1.10))
    b('spine', 'hips', (0, .10, 1.10), (0, .13, 1.46))
    b('chest', 'spine', (0, .13, 1.46), (0, .06, 1.98))
    b('neck', 'chest', (0, -.06, 1.99), (0, -.25, 2.07))
    b('head', 'neck', (0, -.25, 2.09), (0, -.38, 2.42))
    b('jaw', 'head', (0, -.36, 2.20), (0, -.60, 1.98))
    b('bell', 'chest', BT, BM)
    s0, s1 = on_bell(13, -.36, -.02), on_bell(15, -.79, -.02)
    b('shard', 'bell', s0, s1)
    R.add_chain(t, 'tongue', 'bell', [bw((0, 0, -.12)), bw((0, 0, -.90))])
    R.add_chain(t, 'gut', 'spine', [(0, .02, 1.16), (.02, -.22, .92)])
    for s, m in SIDES:
        M = np.array([m, 1, 1])
        sh, el, wr = np.array([.56, .08, 1.98]) * M, np.array([1.17, .27, 1.63]) * M, np.array([1.37, -.10, .68]) * M
        b('clavicle_' + s, 'chest', np.array([.10, .07, 1.97]) * M, sh)
        b('upperarm_' + s, 'clavicle_' + s, sh, el)
        b('forearm_' + s, 'upperarm_' + s, el, wr)
        b('hand_' + s, 'forearm_' + s, wr, HAMMER * M)
        hp, kn, an, ba = (np.array(q) * M for q in ((.20, .08, .88), (.31, -.08, .49), (.30, .06, .13), (.35, -.26, .035)))
        b('thigh_' + s, 'hips', hp, kn)
        b('shin_' + s, 'thigh_' + s, kn, an)
        b('foot_' + s, 'shin_' + s, an, ba)
        e, w = np.array([.19, -.34, .95]) * M, np.array([.040, -.745, .90]) * M
        b('pray_' + s, 'spine', e, w)
        b('phand_' + s, 'pray_' + s, w, w + (-.02 * m, -.06, .21))
        b('rib_' + s, 'chest', np.array([.40, -.06, 1.62]) * M, np.array([.40, -.36, 1.56]) * M)      # opens like a gate when the bell falls out
        R.add_chain(t, 'sleeve' + s, 'upperarm_' + s, [sh * .42 + el * .58 + (0, 0, -.06), sh * .42 + el * .58 + (0, .02, -.32), sh * .42 + el * .58 + (0, .03, -.60)])
        q = el + (wr - el) * .80 + (.10 * m, .02, 0)
        R.add_chain(t, 'link' + s, 'forearm_' + s, [q, q + (.02 * m, 0, -.17), q + (.03 * m, 0, -.36)])
    for k, d in SKIRT.items():
        R.add_chain(t, 'skirt' + k, 'hips', [on_skirt(z, d) for z in (.90, .48, .05)])
    for k, u in (('L', .72), ('C', 0), ('R', -.72)):
        R.add_chain(t, 'cope' + k, 'chest', [on_cope(r, u) for r in (1.2, 2.6, 3.8, 4.95)])
    for k, x in (('L', .34), ('C', 0), ('R', -.34)):
        R.add_chain(t, 'pipe' + k, 'chest', [(x, .34, 2.0), (x * 1.3, .55, 2.6)])
    return t


# --- helpers ---------------------------------------------------------------------------------------------------------
def bvh(ob):
    ob.data.calc_loop_triangles()
    return BVHTree.FromPolygons([v.co for v in ob.data.vertices], [tuple(t.vertices) for t in ob.data.loop_triangles])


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


def push_out(ob, tree, gap, reach=.2):
    """Keep cloth outside of a body."""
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


def no_inside(lo, inward, keep=.05):
    """Drop the hidden side of a hanging sheet. `inward(p)` = direction towards the body for every point."""
    p, n = co(lo), normals(lo)
    side = np.einsum('ij,ij->i', unit(inward(p)), n)
    inner = side > .25
    edge = np.nonzero(np.abs(side) < .45)[0]
    ke = KDTree(max(1, len(edge)))
    for i in edge:
        ke.insert(p[i], int(i))
    ke.balance()
    bm = bmesh.new()
    bm.from_mesh(lo.data)
    bm.verts.ensure_lookup_table()
    n0 = len(bm.faces)
    dead = [f for f in bm.faces if all(inner[v.index] for v in f.verts) and min(ke.find(v.co)[2] or 0 for v in f.verts) > keep]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(lo.data)
    mg.log(f'{lo.name}: {n0} -> {len(bm.faces)} faces, inside removed')
    bm.free()
    return lo


def pleats(ob, along, out, count, amp, seed, small=.30, wander=1.0):
    """Heavy cloth: round pleats with sharp valleys, each with its own depth and its own height where it begins.
    along(p) = 0..1 across the sheet, out(p) = direction away from the body, amp(p) = depth in metres."""
    p = co(ob)
    u = along(p)
    r = S.rng(seed)
    q = np.column_stack([u * 3.1, p[:, 2] * .55, u * 0])
    x = u * count + wander * (.9 * noise.fbm(q, 1.0, 2, seed + 1) + .35 * noise.fbm(np.column_stack([u * 3, p[:, 2] * 1.6, u * 0]), 1.3, 2, seed + 2))
    k = np.floor(x).astype(int)
    lo_ = k.min()
    deep, start = r.uniform(.35, 1.25, np.ptp(k) + 1)[k - lo_], r.uniform(-.25, .25, np.ptp(k) + 1)[k - lo_]
    f = np.abs(np.sin(np.pi * x)) ** .70
    y = x * 2.3 + .4 * noise.fbm(q, 2.0, 2, seed + 3)
    g = np.abs(np.sin(np.pi * y)) ** .9
    a = amp(np.column_stack([p[:, :2], p[:, 2] + start]))
    set_co(ob, p + unit(out(p)) * ((f * deep + g * small - .45) * a)[:, None])
    return ob


def poly_dist(q, line):
    """Distance of points (n,2) to a polyline and how far along it (0..1) the nearest point lies."""
    line = np.asarray(line, float)
    best, at = np.full(len(q), 9.0), np.zeros(len(q))
    n = len(line) - 1
    for i in range(n):
        a, d = line[i], line[i + 1] - line[i]
        t = np.clip(((q - a) @ d) / max(d @ d, 1e-12), 0, 1)
        e = np.linalg.norm(q - (a + t[:, None] * d), axis=1)
        on = e < best
        best[on], at[on] = e[on], (i + t[on]) / n
    return best, at


def fall(d, lo, hi):
    """1 below lo, 0 above hi, smooth between; the limits may be arrays."""
    t = np.clip((hi - d) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def jag(pts, amp, seed, step=.03):
    """Crooked line through (degrees, z) points; returns (arc length, z) in the flat picture of the bell."""
    r = S.rng(seed)
    p = np.array([(math.radians(a) * .34, z) for a, z in pts])
    out = [p[0]]
    for a, b in zip(p[:-1], p[1:]):
        n = max(1, int(np.linalg.norm(b - a) / step))
        w = unit(np.array([-(b - a)[1], (b - a)[0]]))
        for i in range(1, n + 1):
            out.append(a + (b - a) * i / n + (w * r.uniform(-amp, amp) if i < n else 0))
    return np.array(out)


def wet(ob, mask=None):
    """cn_wet: the film of water on skin that looks up."""
    p, n = co(ob), normals(ob)
    w = sm(.10, .62, n[:, 2] + .30 * noise.fbm(p, 5, 3, 401))
    set_attr(ob, 'cn_wet', w if mask is None else w * mask(p))
    return ob


def fray(ob, sigma=.030, cell=.0125, seed=0):
    """cn_fray: 1 along torn edges, rips and holes of a sheet. There a point has cloth on one side only, so a blurred count of the points drops to about half."""
    p = co(ob)
    lo_ = p.min(0) - 4 * sigma
    q = ((p - lo_) / cell).astype(int)
    n = q.max(0) + int(4 * sigma / cell) + 2
    d = np.zeros(n, np.float32)
    d[q[:, 0], q[:, 1], q[:, 2]] = 1                                       # filled cells, so dense spots of the mesh do not count more
    r = int(3 * sigma / cell)
    k = np.exp(-(np.arange(-r, r + 1) * cell / sigma) ** 2 / 2)
    f = np.fft.rfftn(d, n)
    for ax in range(3):
        w = np.zeros(n[ax])
        w[np.arange(-r, r + 1) % n[ax]] = k / k.sum()
        g = np.fft.rfft(w) if ax == 2 else np.fft.fft(w)
        f *= g.reshape([-1 if i == ax else 1 for i in range(3)])
    b = np.fft.irfftn(f, n)[q[:, 0], q[:, 1], q[:, 2]]
    b = b / np.percentile(b, 55)
    b += .10 * noise.fbm(p, 9, 3, 410 + seed)
    set_attr(ob, 'cn_fray', sm(.90, .64, b))
    mg.log(f'{ob.name}: {np.mean(b < .69) * 100:.0f} % of the cloth is torn edge')
    return ob


def chain_pair(name, pts, mat, link=.125, wire=.020, seed=0):
    """Forged chain and its low mesh: the same links with fewer sides."""
    hi = S.chain(name, pts, link, wire, seg=7, ring=16, jitter=10, seed=seed, mat=mat)
    lo = S.chain(name + '_lo', pts, link, wire * 1.10, seg=4, ring=8, jitter=10, seed=seed)
    return hi, tri(lo)


def strand_pair(name, pts, radii, mat, seg=4, sub=5):
    """Hair, weed, drips: a high tube and a low one with `seg` sides."""
    hi = S.tube(name, pts, radii, seg=10, sub=26, mat=mat)
    lo = S.tube(name + '_lo', pts, np.asarray(radii) * 1.05, sub=sub, section=[(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * np.pi, seg, endpoint=False)])
    return hi, tri(lo)


def joined(pairs, name):
    """[(high, low)] -> one part."""
    return mg.util.join([a for a, _ in pairs], name), mg.util.join([b for _, b in pairs], name + '_low')


# --- materials -------------------------------------------------------------------------------------------------------
def layered(m, glow=False, soot=False, trim=None, lead=False, wet=None, fray=None):
    """Extra layers on top of any smart material, each driven by an attribute of the high mesh: woven borders (cn_trim), black mouths (cn_soot),
    pale lead rims (cn_lead), water on skin (cn_wet), torn threads (cn_fray), and the bell: weather (cn_run, cn_burnt, cn_bright), cracks (cn_crack), ember (cn_glow)."""
    g = MT.G(m.node_tree)
    b = B._principled(m)
    P = g.attr('mg_pos', 1)
    color = lambda: b.inputs['Base Color'].links[0].from_socket

    def paint(f, c, rough, metal=None):
        g.put(b.inputs['Base Color'], g.mix(f, color(), c))
        for k, v in (('Roughness', rough), ('Metallic', metal)):
            if v is not None:
                q = b.inputs[k]
                g.put(q, g.lerp(f, q.links[0].from_socket if q.links else q.default_value, v))
    if trim:
        a = g.attr('cn_trim')
        n = g.noise(P, 7, 4, .65)
        w = g.step(g.math('ABSOLUTE', g.sub(g.wave(P, 7, 'DIAGONAL', 2.5, 2), .5)), .10, .28)
        c = g.mix(w, trim[0], trim[1])
        c = g.mix(g.mul(g.attr('mg_cav'), .8), c, '#14120d')
        c = g.mix(g.mul(g.step(g.attr('mg_edge'), .15, .6), .6), c, trim[2])
        c = g.mix(g.step(n, .52, .66), c, color())                       # half of the thread has rotted away
        g.put(b.inputs['Base Color'], g.mix(a, color(), c))
    if wet:                                                               # water stands on what looks up: a film that mirrors, broken by dry islands
        f = g.mul(g.attr('cn_wet'), g.step(g.noise(P, 6, 4, .6), .36, .56))
        paint(g.mul(f, .40), wet, None)
        paint(f, color(), .22)
    if fray:
        paint(g.mul(g.attr('cn_fray'), g.step(g.noise(P, 16, 4, .7), .30, .55, .35, .95)), fray, .93)
    if lead:                                                              # beaten lead, rubbed pale; it is not a mirror, so it reads in the dark as well
        f = g.mul(g.attr('cn_lead'), g.step(g.noise(P, 13, 4, .7), .28, .46, .25, 1))
        paint(f, g.mix(g.step(g.noise(P, 26, 3), .40, .62), '#8f8c80', '#c6c2b2'), .42, .12)
    if soot:
        paint(g.attr('cn_soot'), '#070606', .95)                          # black must not shine
    if glow:
        f = g.attr('cn_run')
        paint(f, g.mix(g.step(g.noise(P, 21, 4, .6), .36, .62), '#16251f', '#2f4d42'), .86, 0)
        paint(g.mul(g.attr('cn_burnt'), .90), '#100d08', .92, 0)            # on top: the verdigris comes out from under the soot
        paint(g.attr('cn_bright'), '#b3955c', .30, .6)
        paint(g.step(g.attr('cn_crack'), .04, .5, 0, .72), '#1b130c', .95, 0)      # heat has blackened the lips
        paint(g.step(g.attr('cn_crack'), .5, .8), '#050302', 1.0, 0)
        a = g.attr('cn_glow')                                              # soft: a deep red that ends in nothing, bright only in the middle of the open splits
        c = g.mix(g.step(a, .0, .55), '#000000', '#8a1e06')
        c = g.mix(g.step(a, .34, .85), c, '#ff5a2a')
        g.put(b.inputs['Emission Color'], g.mix(g.step(a, .94, 1.0), c, '#ff7d42'))
        b.inputs['Emission Strength'].default_value = EMIT
    return m


def mats():
    flesh = dict(base='#4c524a', dark='#2d3430', light='#767b6b', tint='#50393d', tint_amount=.5, edge='#9d9e88', edge_amount=.5, dirt='#101412', rough=.44, rough_var=.3, macro=4.5, detail=1.3, pattern_dark=.34,
                 streaks=.4, streak_scale=9, grime='#1a211e', grime_amount=.55, grime_z=(.2, 1.35))
    pale = {**flesh, 'base': '#9a9880', 'dark': '#5d6054', 'light': '#c2bda1', 'edge': '#d8d3b8', 'tint': '#5c4a48', 'tint_amount': .45, 'grime_amount': 0, 'pattern_dark': .28}
    cloth = dict(base='#2b3a3c', dark='#172022', light='#435552', tint='#2a2f26', tint_amount=.4, edge='#5c6d68', edge_amount=.28, dirt='#080b0b', macro=1.6, rough=.74, rough_var=.3, streaks=.55, streak_scale=8, grime='#0f1516', grime_z=(.0, .75), grime_amount=.7, detail=1.3)
    return dict(
        flesh=layered(MT.dead_skin('flesh', **flesh), wet='#7a7f70'),
        face=layered(MT.dead_skin('face', **pale), soot=True),
        choir=layered(MT.dead_skin('choir', **{**pale, 'base': '#7a7d6b', 'dark': '#464b41', 'light': '#a09f88', 'edge': '#bfbca3'}), soot=True),
        bone=MT.bone('rib', base='#857d64', dark='#4b4636', light='#aaa184', edge='#c9c0a0', edge_amount=.6, tint='#4c4a34', grime_amount=0, detail=1.2),
        bell=layered(MT.bronze('bell', base='#4f4027', dark='#282114', light='#66532f', tint='#302a1d', tint_amount=.55, edge='#7d6840', edge_amount=.35, metal=.5, rough=.54, patina_amount=.14, patina_scale=4.5, patina='#2b463d', grime_amount=0, streaks=.9, streak_scale=8), glow=True),
        pipe=layered(MT.bronze('pipe', base='#5f5c52', dark='#34332d', light='#8b8674', edge='#a9a28a', edge_amount=.45, metal=.5, patina='#3d5b51', patina_amount=.38, patina_scale=3.2, grime='#13110e', grime_z=(1.9, 2.75), grime_amount=.85, streaks=.9, streak_scale=11), soot=True, lead=True),
        iron=MT.rusted_iron('iron', base='#2f3132', dark='#1c1e20', light='#4a4a47', tint='#4b3123', tint_amount=.45, edge='#aaa79a', edge_amount=.85, metal=.6, rough=.6, patina='#573422', patina_amount=.3, patina_scale=8, grime='#0f1212', grime_amount=.0),
        chain=MT.rusted_iron('chain', base='#26292c', dark='#15171a', light='#3c3e40', tint='#4a2f22', tint_amount=.5, edge='#8f908a', edge_amount=.8, metal=.55, rough=.55, patina_amount=.25, grime_amount=0, detail=1.4),
        cope=layered(MT.wool('cope', **cloth), trim=('#6d5d38', '#2f2a1c', '#a08c5c'), fray='#8b978d'),
        robe=MT.wool('skirt', **{**cloth, 'base': '#23282b', 'dark': '#121517', 'light': '#383f41', 'edge': '#58615e'}),
        stole=layered(MT.linen('stole', base='#4a2420', dark='#28120f', light='#683730', edge='#8a5a4a', edge_amount=.4, tint='#33302a', tint_amount=.5, dirt='#0d0807', grime='#141413', grime_z=(.1, .8), grime_amount=.8, detail=1.3), trim=('#7c6a42', '#4a2420', '#b09c68')),
        linen=layered(MT.linen('ruff', base='#67655a', dark='#38372e', light='#858170', edge='#9c967e', edge_amount=.35, tint='#3d4338', tint_amount=.5, dirt='#14140f', grime_amount=0, streaks=.8, streak_scale=7, macro=2.0, detail=1.3), fray='#b5af99'),
        wax=MT.wax('wax', base='#8f8464', dark='#57503a', light='#b3a783', edge='#d2c8a6', tint='#4b4c39', dirt='#25231a', grime_amount=0, detail=1.3),
        hair=MT.leather('hair', base='#15150f', dark='#090907', light='#2a291e', tint='#1d2016', edge='#4a4a3a', edge_amount=.35, rough=.30, scratches=0, grime_amount=0),
        clapper=MT.bronze('hbell', base='#57503a', dark='#2d2a1e', light='#786c49', edge='#b9a878', edge_amount=.85, metal=.55, patina_amount=.5, patina_scale=4, patina='#3b5f54', grime='#0f100d', grime_z=(.0, .5), grime_amount=.6, streaks=.6),
        weed=MT.leather('weed', base='#1f281d', dark='#10150f', light='#34402c', tint='#2c2a1a', edge='#5a6647', edge_amount=.4, rough=.38, scratches=0, grime_amount=0),
    )


# --- high poly: flesh ------------------------------------------------------------------------------------------------
def trunk(t, M):
    ob = [S.ball('hump', (.02, .16, 1.95), (.62, .35, .34), (0, 0, 4)), S.ball('back', (0, .25, 1.55), (.47, .31, .52)), S.ball('pelvis', (0, .10, 1.02), (.42, .38, .32)),
          S.ball('gut', (.04, -.10, .97), (.38, .36, .27), (8, 6, 0)), S.ball('gut2', (-.10, -.16, .86), (.27, .26, .17)),
          S.tube('nape', [(0, .06, 2.05), (0, -.12, 2.08), (0, -.32, 2.18)], [(.26, .21), (.185, .165), (.135, .135)], seg=26, sub=14)]
    for s, m in SIDES:
        k = 1.10 if m > 0 else .96                                      # his left shoulder is the swollen one
        ob += [S.ball('delt', (.55 * m, .08, 1.99), (.235 * k, .225 * k, .20 * k), (0, 14 * m, 0)), S.ball('flank', (.35 * m, .07, 1.56), (.23, .33, .44), (0, -5 * m, 0)),
               S.tube('trap', [(.46 * m, .04, 2.12), (.25 * m, .0, 2.17), (.07 * m, -.14, 2.13)], [.11 * k, .10, .07], seg=14, sub=14),
               S.tube('pec', [(.50 * m, -.08, 1.98), (.36 * m, -.24, 1.97), (.16 * m, -.24, 2.03)], [.11, .085, .07], seg=14, sub=14),
               S.ball('hip', (.24 * m, .07, .84), (.20, .21, .19))]
        for z, r, y in ((1.32, .060, .02), (1.16, .068, .0), (1.03, .058, -.04)):                 # rolls of water under the skin
            ob.append(S.tube('roll', [(.10 * m, .43 + y, z + .03), (.36 * m, .30 + y, z + .02), (.47 * m, .08 + y, z), (.40 * m, -.16 + y, z - .03)], [r * .7, r, r, r * .6], seg=12, sub=22))
    for at, k, yaw, up_, tilt, g in CHOIR:                             # the faces grow out of swellings
        d = facing(yaw, up_)
        ob += [S.ball('boil', np.array(at) - d * .075 * k, (.125 * k, .125 * k, .125 * k)), S.tube('collar', [np.array(at) - d * .16 * k, np.array(at) - d * .02 * k], [.15 * k, .098 * k], seg=18, sub=8)]
    o = K.fuse(ob, .0125, 'trunk', smooth_it=4)
    # the hollow in which the bell hangs, and the torn lips of skin round it
    prof = [(.02, .03), (.18, .02), (.30, -.05), (.315, -.15), (.325, -.30), (.35, -.45), (.40, -.60), (.47, -.76), (.47, -.98), (.02, -1.0)]
    cut = S.lathe('hollow', prof, seg=48)
    S.deform(cut, lambda p, n: bw(p))
    K.boolean(o, [cut])
    K.remesh(o, .0125)
    K.smooth(o, 2)
    p = co(o)
    q = p - BT
    lz, lr = q @ BZ, np.hypot(q @ BX, q @ BY)
    rim = np.exp(-((lr - (bell_r(lz) + .075)) / .045) ** 2) * (lz > -.86) * (lz < -.03)
    K.displace(o, .040, 9, 3, 4, 'ridged', mask=rim, stretch=(.6, .6, 1.6))
    K.displace(o, .030, 2.6, 2, 5, vector=True)
    K.displace(o, .012, 7, 3, 6)
    K.displace(o, .010, 13, 3, 7, 'ridged', stretch=(1.0, 1.0, .45), mask=lambda P, N: sm(-.3, .5, noise.fbm(P, 3, 2, 8)))
    K.displace(o, .010, 9, 2, 9, 'pits', mask=lambda P, N: sm(.0, .5, noise.fbm(P, 2.4, 2, 19)))      # sores
    wet(o, lambda p: sm(1.45, 1.85, p[:, 2]))
    return mg.set_mat(o, M['flesh'])


def ribs(M):
    """The ribcage was bent open and closed again round the bell."""
    ob = []
    for s, m in SIDES:
        for i, z in enumerate((-.17, -.30, -.43, -.57)):
            tip = (40, 29, 34, 45)[i] + (4 if m < 0 else -2) * (i % 2)
            if m > 0 and i == 2:
                tip = 63                                                  # broken off beside the crack
            d = np.linspace(112, tip, 7)
            zz = z - .05 * np.sin(np.linspace(0, 1, 7) * 2.2) + .012 * np.sin(np.arange(7) * 1.7 + i + m)
            off = np.interp(d, [tip, tip + 22, 90, 112], [.016, .066, .090, .03])
            r = np.array([.044, .052, .050, .045, .037, .026, .007 if tip != 63 else .022])
            q = on_bell(d * m, zz, off)
            ob.append(S.tube('rib', q, np.stack([r, r * .72], 1), seg=12, sub=34, up=BZ))
    o = K.fuse(ob, .0075, 'ribs')
    K.displace(o, .006, 14, 3, 11, 'ridged')
    K.displace(o, .010, 4, 2, 12, vector=True)
    K.chip(o, 26, (.012, .03), .4, 13)
    return mg.set_mat(o, M['bone'])


def limb(t, s, m, M):
    """Arm of a crutch: a bloated shoulder that thins to twisted sinew and bare bone."""
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    sh, el, wr = J('upperarm'), J('forearm'), J('hand')
    d1, d2 = unit(el - sh), unit(wr - el)
    F = np.array([0, -1.0, 0])
    X1, X2 = unit(np.cross(d1, F)), unit(np.cross(d2, F))
    k = 1.08 if m > 0 else .97
    L1, L2 = np.linalg.norm(el - sh), np.linalg.norm(wr - el)
    ob = [S.tube('hum', [sh - d1 * .05, sh + d1 * .20, sh + d1 * L1 * .62, el - d1 * .04], np.array([.185, .150, .105, .092]) * k, seg=20, sub=24),
          S.tube('bic', [sh + d1 * .12 + F * .05, sh + d1 * .34 + F * .085, el - d1 * .08 + F * .035], [.075, .092 * k, .04], seg=14, sub=14),
          S.tube('tri', [sh + d1 * .10 - F * .05, sh + d1 * .36 - F * .075, el - F * .055], [.08, .088 * k, .05], seg=14, sub=14),
          S.ball('elb', el, (.105, .105, .098)), S.tube('ole', [el - F * .03, el - F * .10 + (0, 0, .035), el - F * .155 + (0, 0, .085)], [.075, .055, .014], seg=12)]
    for i in range(3):                                                  # three cords that wind round each other
        a = np.linspace(0, 1, 9)
        ph = i * 2.09 + (.6 if m > 0 else 1.7) + a * 2.6 * m
        r = np.interp(a, [0, .2, .55, .85, 1], [.058, .064, .042, .036, .045])
        q = el + np.outer(a, wr - el) + np.outer(np.cos(ph) * r, X2) + np.outer(np.sin(ph) * r, np.cross(d2, X2))
        w = np.interp(a, [0, .18, .5, .85, 1], [.070, .078, .050, .043, .052]) * (1.12, 1.0, .82)[i]
        ob.append(S.tube('cord', q, w, seg=12, sub=34))
    ob += [S.ball('wrist', wr, (.088, .085, .075)), S.tube('stump', [wr - d2 * .10, wr + d2 * .06], [.07, .092], seg=14)]
    o = K.fuse(ob, .0105, 'arm' + s, smooth_it=2)
    K.displace(o, .009, 11, 3, 30 + m, 'ridged', stretch=(1.0, 1.0, .35))
    K.displace(o, .022, 3.2, 2, 40 + m, vector=True)
    K.displace(o, .008, 10, 2, 45 + m, 'pits', mask=lambda P, N: sm(.0, .5, noise.fbm(P, 3, 2, 46)))
    wet(o)
    return mg.set_mat(o, M['flesh'])


def face_shape(gape, seed, voxel=.0052, teeth=True, nose=1.0, rot=0.0):
    """A drowned face that sings, looking to -Y; the skull is about .21 high. rot 1 = the skull shows: great sockets, no nose.
    Returns the mesh with cn_soot in its openings."""
    g = gape
    mc = np.array([0, -.078, -.086 - g * .5])                              # middle of the mouth
    ob = [S.ball('c', (0, .022, .036), (.083, .102, .086)), S.ball('f', (0, -.034, -.026), (.060, .050, .070)), S.ball('occ', (0, .06, -.02), (.068, .06, .07)),
          S.tube('brow', [(.070, -.040, -.008), (.040, -.079, .014), (.012, -.087, .022), (-.012, -.087, .021), (-.040, -.079, .013), (-.070, -.040, -.009)], np.array([.007, .0105, .009, .009, .0105, .007]) * (1 - .62 * rot), seg=10, sub=28),
          S.tube('nose', [(0, -.083, .012), (0, -.099, -.016), (0, -.103, -.034)], np.array([.008, .0095 - .003 * rot, .0125 - .006 * rot]) * nose, seg=10, sub=8),
          S.tube('jaw', [(.063, .004, -.045), (.052, -.032, -.096 - g * .6), (.021, -.062, -.142 - g), (-.021, -.062, -.142 - g), (-.052, -.032, -.096 - g * .6), (-.063, .004, -.045)], [.016, .0155, .0165, .0165, .0155, .016], seg=12, sub=34),
          S.ball('chin', (0, -.065, -.144 - g), (.026, .020, .017))]
    a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
    ob.append(S.tube('lips', np.stack([np.sin(a) * .0285, mc[1] - .004 - .010 * np.cos(a) ** 2 + .008 * np.sin(a) ** 2, mc[2] + np.cos(a) * (.037 + g * .5)], 1), .0068 - .0022 * rot, seg=10, sub=44, closed=True))
    for m in (-1, 1):
        ob += [S.tube('zygoma', [(.028 * m, -.076, -.036), (.057 * m, -.055, -.030), (.075 * m, -.008, -.022)], [.010, .0145, .011], seg=10, sub=14),
               S.tube('cheek', [(.050 * m, -.046, -.045), (.045 * m, -.040, -.085 - g * .4), (.034 * m, -.048, -.130 - g * .85)], [(.013, .016), (.006 - .002 * rot, .014 - .004 * rot), (.012, .015)], seg=10, sub=14),
               S.ball('ear', (.083 * m, .02, -.028), (.010, .021, .033), (0, 0, 16 * m))]
    ob.append(S.tube('throat', [(0, .02, -.05), (0, .0, -.13 - g * .8)], [.058, .050], seg=16, sub=8))
    o = K.fuse(ob, voxel, 'face', smooth_it=2)
    eyes = [((.0320 + .0025 * rot) * m, -.092, -.010 + .002 * rot) for m in (-1, 1)]
    K.boolean(o, [S.ball('mouth', mc + (0, .012, 0), (.0225, .080, .032 + g * .5)), *[S.ball('eye', e, (.0205 - .0005 * rot, .040 + .010 * rot, .0150 + .0045 * rot), (0, (24 - 10 * rot) * np.sign(e[0]), 0)) for e in eyes],
                  *([S.ball('nostril', (.006 * q, -.104, -.030), (.0072, .020, .0125), (0, 16 * q, 0)) for q in (-1, 1)] if rot else [])])
    ob = [o]
    if teeth:
        for i, x in enumerate((-.020, -.0125, -.0045, .004, .012, .0195)):         # long teeth in receding gums
            ob.append(S.tube('tooth', [mc + (x * .95, .004 + abs(x) * .55, .035 + g * .5 - abs(x) * .45), mc + (x, .000 + abs(x) * .55, (.013, .008, .010, .006, .014, .012)[i] + g * .5 - abs(x) * .3)], [.0052, .0036], seg=6, sub=6))
        for i, x in enumerate((-.015, -.005, .005, .0145)):
            ob.append(S.tube('tooth', [mc + (x, .008 + abs(x) * .5, -.035 - g * .5 + abs(x) * .3), mc + (x, .004 + abs(x) * .5, (-.014, -.018, -.010, -.016)[i] - g * .5)], [.0052, .0036], seg=6, sub=6))
    o = K.fuse(ob, voxel, 'face', smooth_it=1)
    K.displace(o, .0060, 13, 3, seed, 'ridged', stretch=(1, 1, .5))
    K.displace(o, .012, 6, 2, seed + 1, vector=True)
    p = co(o)
    dm = np.linalg.norm((p - mc - (0, .02, 0)) / (.0255, .085, .035 + g * .5), axis=1)
    de = np.min([np.linalg.norm((p - np.array(e)) / (.0245 - .001 * rot, .046 + .010 * rot, .0190 + .0040 * rot), axis=1) for e in eyes], 0)
    deep = sm(mc[1] - .010, mc[1] + .016, p[:, 1])
    set_attr(o, 'cn_soot', np.clip(np.maximum(sm(1.06, .86, dm) * deep, sm(1.08, .78, de) * sm(-.094, -.080, p[:, 1])), 0, 1))
    if rot:
        dn = np.min([np.linalg.norm((p - (.006 * q, -.100, -.030)) / (.0085, .016, .0140), axis=1) for q in (-1, 1)], 0)
        run = np.zeros(len(p))                                              # black water has run out of eyes and mouth for years
        for x0, z0, z1, w in ((-.043, -.012, -.125, .0095), (-.030, -.018, -.075, .0065), (.033, -.012, -.145, .0100), (.047, -.016, -.085, .0065), (.018, mc[2] - .050, mc[2] - .100, .0085), (-.012, mc[2] - .055, mc[2] - .090, .0060)):
            x = p[:, 0] - x0 - .004 * np.sin(p[:, 2] * 90 + x0 * 200)
            run = np.maximum(run, np.exp(-(x / w) ** 2) * sm(z1, z1 + .03, p[:, 2]) * sm(z0 + .012, z0 - .004, p[:, 2]))
        stain = sm(.05, .55, noise.fbm(p, 16, 3, seed + 7)) * sm(.02, .10, p[:, 2]) * .45
        set_attr(o, 'cn_soot', np.maximum.reduce([get_attr(o, 'cn_soot'), sm(1.1, .8, dn), run * .95 * (p[:, 1] < -.01), stain, sm(1.45, .95, de) * .80 * (p[:, 1] < -.03),
                                                 .90 * sm(1.25, .55, np.linalg.norm((np.abs(p[:, [0, 2]]) - (.046, .082)) / (.013, .034), axis=1)) * (p[:, 2] < 0) * (p[:, 1] < .0)]))      # hollow cheeks
    return o


def facing(yaw, up):
    a, b = math.radians(yaw), math.radians(up)
    return np.array([math.sin(a) * math.cos(b), -math.cos(a) * math.cos(b), math.sin(b)])


HEAD_AT, HEAD_K, HEAD_UP, HEAD_YAW, GAPE = np.array([0, -.435, 2.315]), 1.72, 13, -4, .046
MOUTH_Z = -.086 - GAPE * .5                                      # where the jaw parts from the skull, in the space of face_shape
# place, size, turn to his left, up, tilt, open mouth
CHOIR = [((.47, -.085, 2.235), 1.10, 24, 38, 12, .034), ((-.44, -.075, 2.22), 1.0, -28, 42, -16, .046), ((.245, .13, 2.40), .98, 10, 56, 18, .024), ((-.225, .17, 2.385), 1.08, -16, 52, 6, .040), ((-.66, .16, 2.17), .84, -52, 46, -22, .030)]


def head(M):
    o = face_shape(GAPE, 60, .0050, nose=.8, rot=1.0)
    S.place(o, HEAD_AT, (-HEAD_UP, 0, HEAD_YAW), HEAD_K)
    mg.set_mat(o, M['face'])
    hair = []
    r = S.rng(61)
    for i, d in enumerate(np.r_[np.linspace(52, 172, 9), np.linspace(-56, -166, 8)]):
        a = math.radians(d + r.uniform(-5, 5))
        up = r.uniform(.055, .095)
        q = np.array([math.sin(a) * .080, .025 - math.cos(a) * .098, up])
        L = r.uniform(.12, .27)
        pts = [q * (.75, .75, 1.15) + (0, 0, .012), q * 1.06, q * (1.20, 1.16, 0) + (0, -.004, up - .07), q * (1.22, 1.2, 0) + (r.uniform(-.01, .01), -.012, up - .07 - L * .55), q * (1.12, 1.15, 0) + (r.uniform(-.015, .015), -.02, up - .07 - L)]
        w = r.uniform(.007, .012)
        hair.append(strand_pair(f'hair{i}', pts, [(w * 1.4, w * .35), (w * 1.6, w * .4), (w * 1.3, w * .5), (w * .9, w * .45), (w * .2, w * .2)], M['hair'], sub=5))
    hi, lo = joined(hair, 'hair')
    for h in (hi, lo):
        S.place(h, HEAD_AT, (-HEAD_UP, 0, HEAD_YAW), HEAD_K)
    return o, hi, lo


def choir(M):
    out = []
    for i, (at, k, yaw, up, tilt, g) in enumerate(CHOIR):
        o = face_shape(g, 70 + 5 * i, .0066, teeth=False, nose=(.8, 1.0, .6, .9, .85)[i])
        S.place(o, (0, 0, 0), (0, tilt, 0))
        S.place(o, (0, 0, 0), (-up, 0, 0))
        S.place(o, np.array(at) - (0, 0, .01), (0, 0, yaw), k)
        out.append(mg.set_mat(o, M['choir']))
    return out


def little_arm(t, s, m, M):
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    a, w, tip = J('pray'), J('phand'), J('phand', 1)
    el = (a + w) / 2 + (.150 * m, -.03, -.110)
    d = unit(tip - w)
    ob = [S.tube('up', [a + (.02 * m, .06, .02), a, el], [.060, .050, .038], seg=12, sub=14), S.ball('elb', el, .043),
          S.tube('rad', [el + (0, -.01, .012), (el + w) / 2 + (0, 0, .016), w + (0, 0, .006)], [.034, .030, .026], seg=10, sub=12), S.tube('uln', [el, (el + w) / 2 - (0, 0, .012), w - (0, 0, .008)], [.032, .024, .023], seg=10, sub=12),
          S.hand('hand', w - (.010 * -m, 0, 0), d, (-m, 0, 0), size=.285, curl=9, spread=3, side=m, thin=.98, seed=80 + m)]
    o = K.fuse(ob, .0062, 'little' + s)
    K.displace(o, .0035, 24, 3, 82 + m, 'ridged')
    K.displace(o, .006, 7, 2, 84 + m, vector=True)
    return mg.set_mat(o, M['face'])


def leg(t, s, m, M):
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    hp, kn, an, ba = J('thigh'), J('shin'), J('foot'), J('foot', 1)
    ob = [S.tube('thigh', [hp + (0, 0, .02), (hp + kn) / 2 + (.02 * m, 0, 0), kn], [.17, .155, .115], seg=18, sub=14), S.tube('shank', [kn, (kn + an) / 2 + (0, .03, 0), an + (0, 0, .02)], [.115, .115, .088], seg=16, sub=14),
          S.tube('foot', [an + (0, .06, -.045), an + (0, -.04, -.03), ba * .6 + an * .4 + (0, 0, -.005), ba + (0, 0, .015)], [(.075, .075), (.088, .085), (.100, .060), (.105, .036)], seg=16, sub=16)]
    for i, x in enumerate((-.078, -.036, .004, .042, .078)):
        k = 1.35 if i == 0 else 1 - .05 * i
        ob.append(S.tube('toe', [ba + (x * m, .02, .012), ba + (x * 1.12 * m, -.045, .020), ba + (x * 1.2 * m, -.090 + .010 * i, .004)], np.array([.026, .027, .018]) * k, seg=10, sub=10))
    o = K.fuse(ob, .0105, 'leg' + s, smooth_it=2)
    K.displace(o, .009, 10, 3, 90 + m, 'ridged')
    K.displace(o, .016, 4, 2, 92 + m, vector=True)
    S.deform(o, lambda P, N: np.column_stack([P[:, :2], np.maximum(P[:, 2], .0)]))
    return mg.set_mat(o, M['flesh'])


# --- high poly: bronze and iron --------------------------------------------------------------------------------------
WEDGE = [(-4, -.86), (-3, -.77), (-9, -.70), (-1, -.62), (-6, -.545), (3, -.47), (0, -.41), (9, -.33), (15, -.40), (12, -.47), (22, -.53), (18, -.61), (29, -.68), (26, -.76), (32, -.86)]
# points (degrees, height), half width where it begins and where it ends: open splits run out into hairlines
CRACKS = [([(9, -.33), (5, -.25), (12, -.18), (7, -.10), (10, -.03)], .0230, .0040), ([(-1, -.62), (-13, -.58), (-22, -.62), (-31, -.56), (-39, -.575)], .0150, .0010), ([(18, -.61), (31, -.55), (39, -.58), (52, -.53)], .0135, .0010),
          ([(3, -.47), (-8, -.40), (-13, -.31), (-21, -.27)], .0095, .0008), ([(12, -.18), (22, -.15), (30, -.19)], .0060, .0005), ([(29, -.68), (43, -.71), (55, -.79)], .0110, .0020), ([(-22, -.62), (-26, -.72), (-24, -.80)], .0060, .0045), ([(-13, -.31), (-11, -.22)], .0035, .0005)]
BANDS = [(-.125, .8), (-.245, 1.0), (-.505, 1.0), (-.655, .9), (-.735, .5)]      # height of the raised rings, how much ran off them


def weather(p, out):
    """What two hundred years under water left on the bell: verdigris that ran down from every ring, soot in the corner below it, bright metal at the lip and where something struck it."""
    a, z = np.arctan2(p[:, 0], -p[:, 1]), p[:, 2]
    ring = lambda k, zz=0: np.column_stack([np.sin(a), np.cos(a), a * 0 + zz]) * k                      # noise that closes round the bell
    run, soot = np.zeros(len(p)), np.zeros(len(p))
    for i, (zb, k) in enumerate(BANDS):
        b = zb - .009
        t = b - z
        sway = .030 * noise.fbm(np.column_stack([np.sin(a), np.cos(a), z * 3.0]), 2.0, 2, 300 + i)
        q = np.column_stack([np.sin(a + sway), np.cos(a + sway), a * 0 + i * 3.7])
        n = noise.fbm(q, 9.0, 3, 310 + i)
        long = .035 + .30 * np.clip(noise.fbm(q, 4.0, 2, 320 + i) + .22, 0, .8)
        on = (t > -.012) * sm(1.0, .15, t / long)
        run = np.maximum(run, on * sm(-.10, .22, n + .16 * sm(.05, .0, t)) * k)
        soot = np.maximum(soot, sm(.070, .006, t + .026 * n) * (t > -.004) * (.55 + .45 * k))
    lip = sm(-.752, -.772, z + .010 * noise.fbm(ring(1, 0), 7, 3, 330))
    scrape = noise.fbm(np.column_stack([a * 3 + z * 5, z * 26, a * 0]), 1.6, 3, 331, kind='ridged')
    hits = np.zeros(len(p))
    for d, zz, r in ((-58, -.60, .13), (61, -.52, .12), (-34, -.36, .07), (47, -.69, .10), (180, -.66, .16)):      # his own hammers
        e = np.hypot(((a - math.radians(d) + np.pi) % (2 * np.pi) - np.pi) * .36, z - zz) / r
        hits = np.maximum(hits, sm(1.0, .2, e) * sm(.52, .72, scrape))
    bright = np.maximum(lip * sm(-.35, .25, noise.fbm(ring(1, 0), 11, 3, 332)), hits * .8)
    return run * out * (1 - .8 * lip), soot * out, bright * np.maximum(out, lip)


def bell(M):
    o = S.lathe('bell', BELL_OUT + BELL_IN, seg=132, n=150, wobble=.004, seed=3)
    ob = [o]
    a = np.linspace(0, 2 * np.pi, 48, endpoint=False)
    for z, r in ((-.105, .011), (-.125, .007), (-.245, .008), (-.505, .009), (-.625, .013), (-.655, .008), (-.735, .010)):
        q = np.stack([np.cos(a) * (bell_r(z) + .001), np.sin(a) * (bell_r(z) + .001), a * 0 + z], 1)
        ob.append(S.tube('band', q, r, seg=8, sub=96, closed=True))
    r = S.rng(21)
    for d in np.arange(-112, 113, 10.2):                               # one line of letters nobody can read any more
        x = lambda u, v: (math.radians(d + u * 6.4), -.185 + v * .034)
        P = lambda u, v: (lambda c: np.array([math.sin(c[0]) * (bell_r(c[1]) + .002), -math.cos(c[0]) * (bell_r(c[1]) + .002), c[1]]))(x(u, v))
        strokes = [((-.4, -1), (-.4, 1))] if r.random() < .8 else [((-.45, -1), (0, 1))]
        for _ in range(r.integers(1, 3)):
            v = r.choice([-1, 0, 1])
            strokes.append(((-.4, v), (.45, r.choice([-1, 0, .9]))))
        for c, e in strokes:
            ob.append(S.tube('letter', [P(*c), P(*e)], .0068, seg=6, sub=5))
    for i in range(3):                                                    # crown staples by which it is sewn to the collar bones
        w = i * 2.09 + .5
        c, s = math.cos(w), math.sin(w)
        ob.append(S.tube('staple', [(c * .04, s * .04, -.01), (c * .07, s * .07, .065), (c * .14, s * .14, .055), (c * .17, s * .17, -.03)], .021, seg=10, sub=18))
    o = K.fuse(ob, .0082, 'bell', smooth_it=1)
    K.dent(o, 22, (.03, .10), .10, 22, lambda P, N: (P[:, 2] < -.12).astype(float))
    K.displace(o, .012, 2.4, 2, 23, vector=True)
    # the splinter beside the crack is a piece of its own
    out = jag(WEDGE, .010, 24)

    def cutter(k):
        c = out.mean(0)
        q = c + (out - c) * k
        v = [(math.sin(x / .34) * rr, -math.cos(x / .34) * rr, z) for rr in (.10, .80) for x, z in q]
        n = len(q)
        return tri(S._fix(mg.util.new_obj('wedge', v, [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)])))
    sh = mg.util.dup(o, 'shard')
    K.boolean(o, [cutter(1.0)])
    K.boolean(sh, [cutter(.965)], 'INTERSECT')
    ring = np.vstack([out, out[:1]])
    lines = [(jag(q, .008, 30 + i), w0, w1) for i, (q, w0, w1) in enumerate(CRACKS)]
    for x in (o, sh):
        K.remesh(x, .0074)
        p, n = co(x), normals(x)
        rad = np.hypot(p[:, 0], p[:, 1])
        q = np.stack([np.arctan2(p[:, 0], -p[:, 1]) * .34, p[:, 2]], 1)
        front = np.abs(q[:, 0]) < .60
        radial = (n[:, 0] * p[:, 0] + n[:, 1] * p[:, 1]) / np.maximum(rad, 1e-4)
        inner = (radial < -.2) & (p[:, 2] < -.10)
        e, _ = poly_dist(q, ring)
        wall = (sm(.016, .008, e) * (radial < .72) if x is o else sm(.034, .022, e) * (radial < .72)) * ~inner      # the broken faces of the big split
        crack = np.maximum(wall, .42 * np.exp(-(e / .016) ** 1.4) * (radial >= .72))
        glow = np.maximum(wall * (.12 + .75 * sm(-.15, .45, noise.fbm(p, 11, 3, 27))) * sm(.0, .012, e + .004), .13 * np.exp(-e / .020))
        cutd = np.zeros(len(p))
        for i, (ln, w0, w1) in enumerate(lines):
            d, t = poly_dist(q, ln)
            u = np.column_stack([t * 9 + i * 5.1, t * 0, t * 0])
            hw = (w0 + (w1 - w0) * t ** .75) * np.clip(1 + 1.1 * noise.fbm(u, 1.0, 2, 40 + i), .25, 1.7)            # it opens and pinches shut
            live = np.clip(.62 + .9 * noise.fbm(u + 3, .8, 2, 60 + i), .12, 1)
            crack = np.maximum(crack, np.maximum(np.clip((hw + .0056 - d) / .0072, 0, 1), .38 * np.exp(-(d / (.006 + hw)) ** 2)))
            glow = np.maximum(glow, np.maximum(fall(d, 0, hw * .95 + .0032) * np.minimum(1, .16 + hw / .0170) * live, .17 * np.minimum(1, hw / .012) * live * np.exp(-d / .020)))
            cutd = np.maximum(cutd, fall(d, .25 * hw, hw + .0045) * np.minimum(.026, .004 + 1.3 * hw))
        for v in (crack, glow, cutd):
            v *= front
        ash = noise.fbm(p, 7, 4, 25, kind='ridged')                       # inside: crusted soot, a few seams still alive high up
        coal = .50 * sm(.56, .86, ash) * sm(-.66, -.30, p[:, 2])
        run, soot, bright = weather(p, sm(.25, .6, radial) * (p[:, 2] < -.09))
        set_co(x, p - n * (cutd * (radial > .2))[:, None])
        set_attr(x, 'cn_glow', np.clip(np.where(inner, coal, glow), 0, 1))
        set_attr(x, 'cn_crack', np.clip(np.where(inner, 0, crack), 0, 1))
        set_attr(x, 'cn_burnt', np.clip(np.where(inner, 1, soot), 0, 1))
        set_attr(x, 'cn_run', np.where(inner, 0, run))
        set_attr(x, 'cn_bright', np.where(inner, 0, bright))
        S.deform(x, lambda P, N: bw(P))
        mg.set_mat(x, M['bell'])
    return o, sh


def clapper(M):
    ob = [S.tube('rod', [(0, 0, -.10), (.006, 0, -.45), (0, 0, -.80)], [.020, .024, .032], seg=12, sub=20), S.ball('knob', (0, 0, -.875), (.088, .088, .080)), S.tube('tail', [(0, 0, -.90), (0, 0, -1.02)], [.045, .030], seg=12, sub=8)]
    o = K.fuse(ob, .0085, 'clapper')
    K.chip(o, 14, (.02, .05), .3, 26)
    K.displace(o, .005, 16, 3, 27)
    S.deform(o, lambda P, N: bw(P))
    return mg.set_mat(o, M['iron'])


# base x, height of the top, radius, extra lean to the side, broken (1 = shorn off, 2 = bent over)
PIPES = [(-.56, 2.33, .056, -6, 0), (-.44, 2.52, .066, -4, 0), (-.29, 2.70, .080, -2, 2), (-.12, 2.65, .074, 1, 0), (.05, 2.80, .098, 0, 0), (.23, 2.69, .084, 1, 0), (.38, 2.40, .072, 3, 1), (.50, 2.56, .062, 5, 0), (.60, 2.36, .048, 7, 0),
         (-.19, 2.44, .048, -8, 0), (.13, 2.42, .050, 6, 0)]


def pipes(M):
    """Ranks of an organ, driven into the back. The low is made by hand: from above one looks into the open ends."""
    r = S.rng(33)
    groups = {'L': [], 'C': [], 'R': []}
    for i, (x, top, rad, lean, broken) in enumerate(PIPES):
        rear = i < 9
        base = np.array([x, (.40 if rear else .27) - .22 * x * x, 1.86])
        tilt, side = math.radians(24 if rear else 15) + r.uniform(-.05, .05), math.radians(x * 24 + lean)
        d = unit(np.array([math.tan(side), math.tan(tilt), 1]))
        L = (top - base[2]) / d[2]
        e, f = unit(np.cross([0, 1, 0], d)), None
        f = np.cross(d, e)
        w = rad
        hp = [(w * .28, 0), (w * .55, .09), (w * .92, .205), (w, .225), (w, .25), (w, L * .5), (w, L - .035), (w * 1.05, L - .026), (w * 1.07, L - .008), (w * 1.02, L), (w * .86, L - .002), (w * .84, L - .06), (w * .82, L - .34), (.004, L - .35)]
        lp = [(w * .30, 0), (w, .22), (w, L * .55), (w * 1.06, L - .012), (w * 1.02, L), (w * .84, L), (w * .80, L - .32), (.006, L - .32)]
        hi = S.lathe(f'pipe{i}', [q for a, b in zip(hp[:-1], hp[1:]) for q in np.linspace(a, b, max(2, int(abs(b[1] - a[1]) / .012)), endpoint=False)] + [hp[-1]], seg=44, smooth_profile=False, wobble=.003, seed=i, mat=M['pipe'])
        lo = S.lathe(f'pipe{i}_lo', lp, seg=10 if w > .07 else 8, smooth_profile=False)
        # mouth: a slot with a flattened lip, on the side that is seen
        face = -1 if (not rear or i % 3 != 2) else 1
        zm = max(.36, L * .46) if rear else L * .42
        for ob in (hi,):
            p = co(ob)
            u, v = p[:, 0] / w, (p[:, 2] - zm)
            on = (p[:, 1] * face > 0) & (np.abs(u) < .70)
            slot, lip, foot = on & (v > 0) & (v < .050), on & (v >= .050) & (v < .17), on & (v <= 0) & (v > -.10)
            p[slot, 1] *= .30
            p[lip, 1] *= np.interp(v[lip], [.050, .17], [.60, 1])
            p[foot, 1] *= np.interp(v[foot], [-.10, 0], [1, .74])
            black = np.where(slot, 1.0, 0)
            black = np.maximum(black, sm(L - .05, L - .16, p[:, 2]) * (np.hypot(p[:, 0], p[:, 1]) < w * .90) * (p[:, 2] > L - .4))
            set_attr(ob, 'cn_soot', black)
            rr = np.hypot(p[:, 0], p[:, 1])
            edge = sm(L - .046, L - .030, p[:, 2]) * (rr > w * .83)                                  # rolled lead on the open end
            lips = on * np.maximum(sm(.030, .012, np.abs(v - .066)), sm(.026, .010, np.abs(v + .014))) * (v != 0)      # and round the mouth
            set_attr(ob, 'cn_lead', np.clip(np.maximum(edge, lips), 0, 1) * (1 - np.where(slot, 1, 0)))
            set_co(ob, p)
        K.dent(hi, 7, (w * .5, w * 1.3), .20, 100 + i, lambda P, N: (P[:, 2] < L - .1).astype(float))
        ph = r.uniform(0, 6.28, 2)
        for ob in (hi, lo):
            p = co(ob)
            z = p[:, 2]
            if broken == 1:                                               # torn off at a slant
                cut = L - .16 + p[:, 0] * 2.2 + .020 * np.sin(np.arctan2(p[:, 1], p[:, 0]) * 3 + 1)
                p[:, 2] = np.where(z > L - .36, L - .36 + (z - (L - .36)) / .36 * (cut - (L - .36)), z)
            z = p[:, 2]
            if broken == 2:                                               # kinked over
                k = sm(L * .66, L * .74, z)
                p[:, 2] = np.where(z > L * .7, L * .7 + (z - L * .7) * .45, z)
                p[:, 0] -= np.maximum(z - L * .7, 0) * .92 * k
                p[:, 1] += np.maximum(z - L * .7, 0) * .15 * k
            p[:, 0] += .010 * np.sin(z * 3.0 + ph[0]) * sm(.1, .5, z)
            p[:, 1] += .010 * np.sin(z * 3.4 + ph[1]) * sm(.1, .5, z)
            set_co(ob, base + np.outer(p[:, 0], e) + np.outer(p[:, 1], f) + np.outer(p[:, 2], d))
        K.displace(hi, .0035, 14, 3, 120 + i)
        groups['L' if x > .30 else 'R' if x < -.22 else 'C'].append((hi, tri(lo)))
    return {k: joined(v, 'pipes' + k) for k, v in groups.items()}


def windchest(M):
    """The iron comb that holds the ranks, nailed through his shoulder blades."""
    q = [(-.66, .13, 2.10), (-.44, .35, 2.21), (-.16, .46, 2.27), (.16, .46, 2.27), (.46, .35, 2.19), (.67, .12, 2.07)]
    sq = [(1, .55), (.8, 1), (-.8, 1), (-1, .55), (-1, -.55), (-.8, -1), (.8, -1), (1, -.55)]
    ob = [S.tube('rail', np.array(q), [(.018, .040)] * 6, sub=60, section=sq, up=(0, 0, 1)), S.tube('rail2', np.array(q) * (1.03, 1, 1) + (0, .02, -.16), [(.016, .032)] * 6, sub=60, section=sq, up=(0, 0, 1))]
    o = K.fuse(ob, .0085, 'comb', smooth_it=0)
    K.chip(o, 40, (.012, .035), .4, 34)
    K.displace(o, .012, 4, 2, 35, vector=True)
    mg.set_mat(o, M['iron'])
    ns = []
    for i, (p, d, L) in enumerate((((-.52, .24, 2.22), (.3, -.5, -.9), .24), ((-.30, .40, 2.29), (.2, -.5, -.9), .22), ((.30, .41, 2.28), (-.1, -.6, -.9), .22), ((.55, .22, 2.19), (-.3, -.5, -.9), .24))):
        ns.append(S.nail(f'nail{i}', p, d, L, .042, seed=i, mat=M['iron']))
    return [o, *ns]


def nails(M):
    """Bell nails, driven in where the vestments tried to slip."""
    r = S.rng(36)
    ob = []
    for i, (p, d) in enumerate((((.70, -.06, 2.13), (-.5, .4, -.7)), ((.63, .08, 2.23), (-.3, .0, -.9)), ((-.66, -.04, 2.10), (.5, .4, -.7)), ((-.55, .02, 2.20), (.3, .1, -.9)), ((.29, -.16, 2.23), (-.1, .5, -.8)), ((-.27, -.14, 2.22), (.1, .5, -.8)))):
        d = unit(np.array(d) + r.normal(0, .12, 3))
        ob.append((S.nail(f'spike{i}', np.array(p) - d * .10, d, .26, .038, bend=.10, seed=i, mat=M['iron']), None))
        q = np.array(p) - d * .10
        sq = [(1, 1), (-1, 1), (-1, -1), (1, -1)]
        lo = mg.util.join([S.tube('a', [q, q + d * .20], [.013, .010], sub=2, section=sq), S.tube('b', [q - d * .021, q + d * .006], [.033, .030], sub=2, section=sq)], f'spike{i}_lo')
        ob[-1] = (ob[-1][0], tri(lo))
    return joined(ob, 'nails')


def hammer(t, s, m, M):
    """Bell hammer: a bell hung on its side in an iron fork, its mouth ahead of him, a claw behind. Returns the bronze and the iron."""
    c, wr = HAMMER * (m, 1, 1), R.J(t, 'hand_' + s)
    k = 1.0 if m > 0 else 1.05
    prof = [(.02, -.225), (.075, -.220), (.128, -.195), (.158, -.135), (.170, -.03), (.182, .09), (.210, .19), (.254, .27), (.284, .318), (.283, .340), (.262, .338), (.225, .262), (.180, .17), (.150, .05), (.135, -.08), (.09, -.13), (.02, -.14)]
    sh = S.lathe('hbell', prof, seg=64, n=110, wobble=.004, seed=5 + m)
    a = np.linspace(0, 2 * np.pi, 32, endpoint=False)
    rr = lambda z: float(np.interp(z, [-.135, -.03, .09, .19, .27], [.158, .170, .182, .210, .254]))
    ob = [sh] + [S.tube('band', np.stack([np.cos(a) * rr(z), np.sin(a) * rr(z), a * 0 + z], 1), w, seg=8, sub=72, closed=True) for z, w in ((-.085, .011), (.035, .010), (.150, .008), (.245, .012))]
    ob += [S.tube('rod', [(0, 0, -.10), (.02, .03, .12), (.035, .05, .255)], [.022, .024, .03], seg=10, sub=10), S.ball('tongue', (.040, .055, .285), .070)]
    o = K.fuse(ob, .0090, 'hbell' + s, smooth_it=1)
    lay = lambda p, n: np.stack([p[:, 0] * k, -p[:, 2], p[:, 1] * min(k, 1.0)], 1)              # its axis lies along the figure, the mouth in front
    S.deform(o, lay)
    K.dent(o, 12, (.03, .09), .14, 52 + m)
    K.chip(o, 26, (.02, .05), .45, 50 + m, lambda P, N: sm(-.24, -.30, P[:, 1]))
    K.displace(o, .012, 3.0, 2, 54 + m, vector=True)
    K.displace(o, .004, 15, 3, 56 + m)
    mg.set_mat(o, M['clapper'])
    sq = [(1, .35), (.55, 1), (-.55, 1), (-1, .35), (-1, -.35), (-.4, -1), (.4, -1), (1, -.35)]
    q = wr - c
    top = np.array([.0, .02, .215])
    d = unit(q - top)
    ir = [S.tube('hook', [(0, .19, .0), (.0, .30, .055), (.01, .42, .075), (.02, .525, .030), (.02, .575, -.075), (.005, .555, -.190), (-.01, .50, -.272)], [(.050, .070), (.044, .064), (.040, .056), (.036, .048), (.029, .038), (.018, .022), (.004, .006)], sub=54, section=sq, up=(1, 0, 0)),
          S.tube('spur', [(0, .36, .10), (0, .40, .17), (0, .47, .205)], [.028, .019, .004], seg=8, sub=12),
          S.tube('socket', [top - d * .02, top + (q - top) * .5, q - d * .02, q + d * .055], [(.070, .085), (.060, .066), (.082, .088), (.100, .104)], seg=24, sub=24)]
    for w in (-1, 1):                                                       # fork
        ir += [S.tube('fork', [top + (0, 0, .015), (.10 * w, .01, .225), (.185 * w, .0, .145), (.205 * w, .0, .0), (.198 * w, .0, -.055)], [(.030, .055), (.030, .052), (.026, .048), (.026, .050), (.020, .034)], sub=36, section=sq, up=(0, 1, 0)),
               S.tube('pin', [(.17 * w, 0, 0), (.245 * w, 0, 0)], [.040, .030], seg=10, sub=8)]
    for f, r in ((.42, .083), (.86, .104)):
        e1 = unit(np.cross(d, [0, 1, 0]))
        e2 = np.cross(d, e1)
        b = np.linspace(0, 2 * np.pi, 24, endpoint=False)
        ir.append(S.tube('ring', top + (q - top) * f + np.outer(np.cos(b) * r, e1) + np.outer(np.sin(b) * r, e2), .018, seg=8, sub=44, closed=True))
    i = K.fuse(ir, .0088, 'fork' + s, smooth_it=1)
    K.chip(i, 44, (.02, .05), .38, 60 + m)
    K.displace(i, .008, 4, 2, 62 + m, vector=True)
    K.displace(i, .005, 14, 3, 64 + m)
    mg.set_mat(i, M['iron'])
    for x in (o, i):
        S.deform(x, lambda P, N: np.column_stack([P[:, 0] + c[0], P[:, 1] + c[1], np.maximum(P[:, 2] + c[2], .0)]))
    return [o, i]


# --- high poly: cloth ------------------------------------------------------------------------------------------------
def skirt(M):
    cv = []
    for i, z in enumerate((1.10, .92, .65, .35, .13, .012)):
        d = np.linspace(0, 360, 40, endpoint=False)
        q = on_skirt(z, d)
        front = np.exp(-(((d + 180) % 360 - 180) / 34) ** 2)
        q[:, 2] += front * (-.13, -.05, .0, .06, .13, .17)[i] + (.05 if i == 0 else 0) * (1 - front)
        q[:, 1] -= front * (.05, .07, .05, .03, .0, -.02)[i]                  # it hangs over the belly
        cv.append(q)
    c = S.cloth('skirt', cv, closed=True, res=(300, 110), folds=5, fold_amp=.018, fold_top=.12, torn=.17, rips=9, holes=4, thick=0, seed=140)
    ang = lambda P: np.arctan2(P[:, 0], P[:, 1] - .08) / (2 * np.pi) + .5
    pleats(c, ang, lambda P: np.column_stack([P[:, 0], P[:, 1] - .08, P[:, 2] * 0]), 17, lambda P: .115 * sm(1.0, .25, P[:, 2]) + .02, 143)
    S.solidify(c, .030)
    K.remesh(c, .0125)
    K.displace(c, .005, 6, 3, 141, stretch=(1, 1, .4))
    K.displace(c, .022, 2.6, 3, 142, vector=True)
    S.deform(c, lambda P, N: np.column_stack([P[:, :2], np.maximum(P[:, 2], .0)]))
    return mg.set_mat(c, M['robe'])


def cope(M, body):
    u = np.linspace(-1, 1, 21)
    cv = [on_cope(r, u) for r in (0, 1, 2, 3, 4, 5)]
    c = S.cloth('cope', cv, res=(240, 130), folds=3, fold_amp=.022, fold_top=.10, torn=.26, rips=7, holes=5, thick=0, seed=150)
    wide = lambda P: np.interp(P[:, 2], [.1, .5, 1.0, 1.5, 2.1], [.86, .77, .69, .67, .68])
    pleats(c, lambda P: np.arcsin(np.clip(P[:, 0] / wide(P), -1, 1)) / np.pi + .5, lambda P: np.column_stack([P[:, 0] * .7, np.maximum(P[:, 1], .1), P[:, 2] * 0]), 9, lambda P: .150 * sm(1.75, .55, P[:, 2]) + .012, 153)
    S.solidify(c, .032)
    K.remesh(c, .0125)
    push_out(c, body, .030)
    K.smooth(c, 1)
    K.displace(c, .005, 6, 3, 151, stretch=(1, 1, .4))
    K.displace(c, .024, 2.4, 3, 152, vector=True)
    S.deform(c, lambda P, N: np.column_stack([P[:, :2], np.maximum(P[:, 2], .0)]))
    p = co(c)
    e = [S.spline(np.array([on_cope(r, k) for r in np.linspace(0, 5, 12)]), 90) for k in (-1.0, 1.0)]
    d = np.min([np.min(np.linalg.norm(p[:, None, :] - q[None], axis=2), 1) for q in e], 0)
    hem = p[:, 2] - np.interp(np.abs(p[:, 0]), [0, .8], [.14, .28])
    # the cross of the vestment: a band down the back and two arms to the shoulders
    y = np.minimum(np.abs(p[:, 0] - .02 * np.sin(p[:, 2] * 5)) + 9 * (p[:, 2] > 1.52), np.abs(np.abs(p[:, 0]) * .72 - (p[:, 2] - 1.46) * .69) + 9 * (p[:, 2] < 1.40))
    cross = sm(.090, .078, y) * (p[:, 1] > .2)
    set_attr(c, 'cn_trim', np.clip(np.maximum.reduce([sm(.135, .115, d) * sm(.015, .03, d), sm(.05, .035, np.abs(hem - .16)), cross]), 0, 1))
    return mg.set_mat(fray(c), M['cope'])


STOLE = [(.20, -.13, 2.13), (.335, -.27, 2.02), (.425, -.40, 1.82), (.455, -.50, 1.52), (.440, -.56, 1.22), (.405, -.57, .94), (.415, -.62, .62), (.44, -.70, .30)]


def stole(s, m, M):
    q = S.spline(np.array(STOLE) * (m, 1, 1), 26)
    if m < 0:
        q = q[:22]                                                        # the right end is torn off
    T = unit(np.gradient(q, axis=0))
    out = unit(np.stack([q[:, 0] * .55, q[:, 1] * 1.0 + .1, q[:, 0] * 0 + .15], 1))
    side = unit(np.cross(T, out))
    cv = [np.array([a + b * w * .082 for w in np.linspace(-1, 1, 7)]) for a, b in zip(q, side)]
    c = S.cloth('stole' + s, cv, res=(40, 170), folds=2, fold_amp=.012, fold_top=.3, torn=.09, rips=2, thick=.026, seed=160 + m)
    K.remesh(c, .0100)
    K.displace(c, .014, 3.5, 2, 162 + m, vector=True)
    K.displace(c, .005, 10, 3, 164 + m, 'ridged')
    p = co(c)
    i = np.argmin(((p[:, None] - q[None]) ** 2).sum(2), 1)
    w = np.abs(np.einsum('ij,ij->i', p - q[i], side[i])) / .082
    z = np.linspace(0, 1, len(q))[i]
    bar = np.cos(z * 40) > .35
    set_attr(c, 'cn_trim', np.clip(np.maximum(sm(.70, .78, w) * sm(1.02, .95, w), bar * sm(.55, .45, w) * .9), 0, 1))
    return mg.set_mat(c, M['stole'])


def ruff(M):
    """What is left of the choir collar: pleated linen, soaked, hanging on one side."""
    cv = []
    for r, dz in ((.145, .055), (.215, .045), (.290, .0), (.345, -.075)):
        d = np.linspace(0, 360, 48, endpoint=False)
        a = np.radians(d)
        z = 2.085 + dz - .085 * np.cos(a) * (r / .3) - .05 * np.sin(a - .4) * (r / .3) ** 2
        y = -.175 - np.cos(a) * r * .92
        cv.append(np.stack([np.sin(a) * r * 1.02, y, z], 1))
    c = S.cloth('ruff', cv, closed=True, res=(300, 46), folds=17, fold_amp=.026, fold_top=.45, torn=.26, rips=6, thick=.020, seed=170)
    K.remesh(c, .0088)
    K.displace(c, .006, 9, 3, 171, 'ridged')
    K.displace(c, .018, 4, 2, 172, vector=True)
    return mg.set_mat(fray(c, .022, .010, 1), M['linen'])


def sleeve(t, s, m, M):
    """Rags of the surplice over the upper arm."""
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    sh, el = J('upperarm'), J('forearm')
    a = [sh + (el - sh) * f for f in np.linspace(.12, .93, 8)]
    d = unit(el - sh)
    k = 1.08 if m > 0 else .97
    rad = np.interp(np.linspace(.12, .93, 8), [0, .3, .6, 1], [.20, .185, .150, .130]) * k
    up = unit(np.array([0, 0, 1.0]) - d * d[2])
    walls = []
    for w in (-1, 1):
        f = np.cross(d, up)
        f = f if f[1] * w > 0 else -f
        cv = []
        drop = np.interp(np.linspace(0, 1, 8), [0, .35, .7, 1], [.16, .50, .60, .34]) * (1 if m > 0 else .82) * (1 if w > 0 else .8)
        for g in range(5):
            row = []
            for i, q in enumerate(a):
                r = rad[i]
                row.append(q + (up * r, up * r * .72 + f * r * .72, f * r * 1.03, f * r * 1.05 - (0, 0, drop[i] * .5), f * r * .95 - (0, 0, drop[i]))[g])
            cv.append(np.array(row))
        walls.append(S.cloth('rag', cv, res=(110, 80), folds=4, fold_amp=.030, fold_top=.08, torn=.34, rips=5, holes=3, thick=.024, seed=180 + w + 4 * m))
    o = K.fuse(walls, .0112, 'sleeve' + s, smooth_it=1)
    K.displace(o, .010, 7, 3, 184 + m, 'ridged', stretch=(1, 1, .5))
    K.displace(o, .018, 3, 2, 186 + m, vector=True)
    return mg.set_mat(fray(o, .026, .0112, 2), M['linen'])


def weeds(M, body):
    """Kelp over pipes, shoulders and hump."""
    r = S.rng(190)
    out = []
    for i, (p, L) in enumerate((((-.40, .45, 2.50), .36), ((.42, .43, 2.52), .42), ((.17, .56, 2.55), .30), ((-.13, .54, 2.52), .34), ((.60, -.06, 2.14), .40), ((-.62, -.05, 2.10), .34), ((.72, .06, 2.08), .46), ((-.30, -.02, 2.24), .22), ((-.70, .10, 2.02), .42))):
        p = np.array(p)
        w = r.uniform(.017, .028)
        sw = r.normal(0, .03, 3)
        q = [p + (0, .03, -.03), p + (0, -.03, .03), p + (sw[0], -.075 + sw[1], -L * .35), p + (sw[0] * 1.6, -.085 + sw[2], -L * .7), p + (sw[0] * 1.2, -.08, -L)]
        out.append(strand_pair(f'weed{i}', q, [(w * .5, w * .3), (w, w * .35), (w * 1.25, w * .35), (w * .9, w * .35), (w * .15, w * .2)], M['weed'], sub=7))
    return joined(out, 'weeds')


def dead_candles(M, body):
    """Office candles that the water put out, on the lower shoulder; their wax holds the cope."""
    r = S.rng(195)
    ob, lo = [], []
    top = lambda x, y: cast(body, (x, y, 2.8), (x, y, 1.7), 0)
    for i, (x, y, h, w) in enumerate(((-.50, .10, .17, .032), (-.56, .03, .11, .030), (-.44, .15, .10, .028), (-.585, .12, .13, .026), (-.36, .07, .085, .027))):
        b = top(x, y) - (0, 0, .02)
        lean = np.array([-.10 + r.normal(0, .06), r.normal(0, .08), 0])
        ob.append(S.candle(f'candle{i}', b, w, h + .02, 6, 196 + i))
        S.deform(ob[-1], lambda p, n, b=b, lean=lean: p + lean * np.maximum(p[:, 2:3] - b[2], 0) * 2)
        lo.append(S.tube(f'candle{i}_lo', [b, b + lean * h * 1.1 + (0, 0, (h + .02) * .55), b + lean * h * 2 + (0, 0, h + .02)], np.array([w * 1.6, w * 1.12, w * 1.02]), sub=3, section=[(math.cos(a), math.sin(a)) for a in np.linspace(0, 6.283, 6, endpoint=False)]))
    pool = [S.ball('pool', top(x, y) + (0, 0, .004), (rx, ry, .028), (0, -8, z)) for x, y, rx, ry, z in ((-.50, .09, .15, .11, 10), (-.40, .10, .10, .08, 30), (-.60, .06, .08, .07, 0))]
    runs = []
    for i in range(9):
        a = r.uniform(-1.2, 1.6)
        x, y = -.52 - .10 * math.cos(a) * r.uniform(.6, 1.1), .06 - .13 * math.sin(a)
        q = [top(x + (x + .50) * f, y + (y - .08) * f) for f in np.linspace(0, r.uniform(.5, 1.6), 5)]
        runs.append(S.tube('run', q, [.022, .017, .015, .015, .019], seg=8, sub=18))
    p = K.fuse(ob + pool + runs, .0088, 'candles', smooth_it=1)
    K.displace(p, .005, 14, 3, 199)
    return mg.set_mat(p, M['wax'])


def small_bells(M):
    """Hand bells of the choir, tied to the belt and to the horns of the hammers."""
    out = []
    for i, (p, k) in enumerate((((.37, -.52, .83), 1.0), ((.46, -.40, .80), .78), ((-.42, -.47, .82), .92))):
        p = np.array(p)
        prof = np.array([(.010, .060), (.034, .052), (.043, .018), (.050, -.025), (.066, -.066), (.071, -.080), (.056, -.082), (.030, -.050)]) * k
        hi = [S.lathe('hb', prof, seg=36, wobble=.003, seed=i, loc=p - (0, 0, .10), mat=M['pipe']), S.chain('hc', [p + (0, .02, .06), p - (0, 0, .035)], .045, .009, seed=i, mat=M['chain']), S.ball('hk', p - (0, 0, .185 * k), .019 * k, mat=M['chain'])]
        lo = [S.lathe('hb_lo', np.array([(.008, .062), (.040, .046), (.050, -.020), (.074, -.082), (.030, -.055)]) * k, seg=8, smooth_profile=False, loc=p - (0, 0, .10)), S.tube('hc_lo', [p + (0, .02, .06), p - (0, 0, .04)], .016, sub=2, section=[(1, 0), (-.5, .87), (-.5, -.87)])]
        out.append((mg.util.join(hi, f'hb{i}'), tri(mg.util.join(lo, f'hb{i}_lo'))))
    return joined(out, 'handbells')


def chains(t, M):
    out = {}
    out['yokeL'] = chain_pair('yokeL', [(.31, .05, 2.27), (.40, -.16, 2.16), (.445, -.36, 1.98), on_bell(66, -.34, .115), on_bell(62, -.56, .10), on_bell(66, -.76, .06), (.40, -.40, 1.02)], M['chain'], .150, .0235, 1)
    out['yokeR'] = chain_pair('yokeR', [(-.27, .06, 2.28), (-.37, -.14, 2.16), (-.42, -.36, 1.98), on_bell(-67, -.34, .115), on_bell(-60, -.55, .12), on_bell(-54, -.70, .10), on_bell(-52, -.86, .07)], M['chain'], .150, .0235, 2)
    out['bind'] = chain_pair('bind', [(-.62, .12, 2.24), (-.44, .20, 2.33), (-.22, .235, 2.40), (.04, .24, 2.42), (.28, .22, 2.40), (.50, .16, 2.31), (.66, .06, 2.20)], M['chain'], .140, .021, 3)
    for s, m in SIDES:
        el, wr = R.J(t, 'forearm_' + s), R.J(t, 'hand_' + s)
        d = unit(wr - el)
        e1 = unit(np.cross(d, [0, -1, 0]))
        e2 = np.cross(d, e1)
        n = 2.9 if m > 0 else 2.2
        a = np.linspace(0, 1, 26)
        f = np.interp(a, [0, 1], [.44, .80])
        rr = np.interp(f, [.4, .6, .8], [.112, .100, .094])
        w = a * n * 2 * np.pi * m + (0 if m > 0 else np.pi) - n * 2 * np.pi * m
        q = el + np.outer(f, wr - el) + np.outer(np.cos(w) * rr * m, e1) * (1 if m > 0 else -1) + np.outer(np.sin(w) * rr, e2)
        out['wrap' + s] = chain_pair('wrap' + s, q, M['chain'], .100, .0190, 5 + m)
        k = [R.J(t, f'link{s}_1'), R.J(t, f'link{s}_2'), R.J(t, f'link{s}_2', 1)]
        out['tail' + s] = chain_pair('tail' + s, [k[0] + (0, 0, .03), *k], M['chain'], .150, .0225, 8 + m)
    return out


def high():
    t = bones()
    M = mats()
    P = mg.Parts()
    BODY = ['hips', 'spine', 'chest', 'neck', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R', 'gut']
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
        hi, lo = got if isinstance(got, tuple) else (got, None)            # a list of objects is joined by P.add
        P.add(name, hi, tris, low=lo, **k)

    tr = trunk(t, M)
    body = bvh(tr)
    put('trunk', tr, 5600, bone=BODY, power=3, smooth=14)
    put('ribs', make(ribs, M), 900, bone='chest', texel=1.1)
    h = make(head, M)
    if h:
        put('head', h[0], 2500, bone=['head', 'jaw'], texel=1.5)
        put('hair', h[1:], bone='head')
    for i, c in enumerate(make(choir, M) or ()):
        put(f'choir{i}', c, 900, bone='chest', texel=1.3)
    h = make(bell, M)
    if h:
        put('bell', h[0], 2700, bone='bell', texel=1.5)
        put('shard', h[1], 380, bone='shard', texel=1.5)
    put('clapper', make(clapper, M), 200, bone='tongue_1', texel=.8)
    for k, h in (make(pipes, M) or {}).items():
        put('pipes' + k, h, bone=f'pipe{k}_1', cage=.028)
    h = make(windchest, M)
    if h:
        put('comb', h, 640, bone='chest', texel=.8)
    put('nails', make(nails, M), bone='chest', texel=.8)
    for s, m in SIDES:
        put('arm' + s, make(limb, t, s, m, M), 1900, bone=['clavicle_' + s, 'upperarm_' + s, 'forearm_' + s, 'hand_' + s], power=5, smooth=7)
        put('hammer' + s, make(hammer, t, s, m, M), 1700, bone='hand_' + s, texel=1.1)
        put('leg' + s, make(leg, t, s, m, M), 620, bone=['hips', 'thigh_' + s, 'shin_' + s, 'foot_' + s], power=5, smooth=3, texel=.8)
        put('little' + s, make(little_arm, t, s, m, M), 720, bone=['pray_' + s, 'phand_' + s], power=6, texel=1.2)
        put('sleeve' + s, make(sleeve, t, s, m, M), 900, bone=['upperarm_' + s, 'sleeve' + s], power=4, smooth=3, texel=.85)
        put('stole' + s, make(stole, s, m, M), 480, bone='chest', texel=.9)
    c = make(skirt, M)
    if c:
        put('skirt', (c, no_inside(B.make_low(c, 5600, keep_loose=True), lambda p: np.column_stack([-p[:, 0], .1 - p[:, 1], p[:, 0] * 0]))), bone='hips', texel=.75)
    c = make(cope, M, body)
    if c:
        put('cope', (c, no_inside(B.make_low(c, 5600, keep_loose=True), lambda p: np.column_stack([-p[:, 0], .0 - p[:, 1], -.25 * sm(1.7, 2.2, p[:, 2])]))), bone='chest', texel=.8)
    put('ruff', make(ruff, M), 1700, bone='chest', texel=1.0)
    put('weeds', make(weeds, M, body), bone='chest', texel=.8)
    put('candles', make(dead_candles, M, body), 640, bone='chest', texel=1.0)
    put('handbells', make(small_bells, M), bone='gut_1')
    for k, h in (make(chains, t, M) or {}).items():
        put(k, h, bone={'wrapL': 'forearm_L', 'wrapR': 'forearm_R', 'tailL': ['linkL'], 'tailR': ['linkR']}.get(k, 'chest'), texel=.8)
    for p in P:
        K.finish(p['high'])
        mg.log(f"{p['name']}: high {mg.util.tri_count(p['high'])} low {p['tris'] or mg.util.tri_count(p['low'])}")
    P.tag()
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] or mg.util.tri_count(p['low']) for p in P), 'bones', len(t))
    if bad:
        mg.log('BROKEN PARTS', bad)


# --- bake, in two jobs ------------------------------------------------------------------------------------------------
def low():
    """First half of B.bake: low meshes, ambient occlusion, atlas."""
    parts = mg.Parts.load()
    lows, off, x0 = [], [], 0.0
    for i, p in enumerate(parts):
        h = p['high']
        set_attr(h, 'mg_pos', co(h))
        lo = p['low'] or B.make_low(h, p['tris'], p['voxel'], p['keep_loose'])
        lo.data.materials.clear()
        hp, T = co(h), bvh(lo)
        d = np.array([(T.find_nearest(Vector(q))[3] or 0) for q in hp[np.linspace(0, len(hp) - 1, min(len(hp), 2500)).astype(int)]])
        ext = p['cage'] or float(np.percentile(d, 99.5) * 1.35 + .003)
        for o in (h, lo):
            o.data.attributes.new('mg_part', 'INT', 'POINT').data.foreach_set('value', np.full(len(o.data.vertices), i, np.int32))
        w = float(np.ptp(hp[:, 0]))
        off.append(x0 - hp[:, 0].min())
        x0 += w + .4
        set_attr(lo, 'mg_ext', np.full(len(lo.data.vertices), ext))
        lows.append(lo)
        mg.log(f"part {p['name']}: high {mg.util.tri_count(h)} low {mg.util.tri_count(lo)} cage {ext * 1000:.0f}")
    HI, LO = mg.util.join([p['high'] for p in parts], ID + '_high'), mg.util.join(lows, ID)
    HI.hide_render, LO.hide_render = False, True
    B.vertex_ao(HI, 20, .55, False, soften=4)
    base, ao = co(HI), get_attr(HI, 'mg_ao')[:, 0]
    kd = KDTree(len(base))
    for i, q in enumerate(base):
        kd.insert(q, i)
    kd.balance()
    ao_lo = np.array([np.mean([ao[j] for _, j, _ in kd.find_n(q, 3)]) for q in co(LO)])
    B.uv_atlas(LO, [p['texel'] for p in parts], 4 / TEXTURE, 72, 'charts', ao_lo, want=.50)
    LO['mg_parts'] = json.dumps([{'name': p['name'], 'bone': p['bone']} | {k: p[k] for k in ('smooth', 'power') if k in p} for p in parts])
    LO['cn_off'] = json.dumps(off)
    mg.log(f'low mesh {mg.util.tri_count(LO)} triangles')


def blacken(px, LO, HI):
    """Rays into a mouth or an eye may end on the wrong wall: whatever lies deep inside is painted black afterwards."""
    p, a = co(HI), get_attr(HI, 'cn_soot')
    near = np.nonzero(a > .02)[0]
    part, black = get_attr(LO, 'mg_part'), np.zeros(len(LO.data.vertices))
    kd = KDTree(len(p))
    for i in range(len(p)):
        kd.insert(p[i], i)
    kd.balance()
    for v in np.nonzero(np.isin(part, np.unique(get_attr(HI, 'mg_part')[near])))[0]:
        black[v] = np.mean([a[i] for _, i, _ in kd.find_n(LO.data.vertices[v].co, 3)])
    uv = np.empty(len(LO.data.loops) * 2, np.float32)
    LO.data.uv_layers[0].data.foreach_get('uv', uv)
    uv, n = uv.reshape(-1, 2) * len(px) - .5, 0
    for f in LO.data.polygons:
        w = black[list(f.vertices)]
        if w.min() < .62 or len(w) != 3:
            continue
        q = uv[list(f.loop_indices)]
        x0, y0 = np.maximum(np.floor(q.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(q.max(0)).astype(int) + 1, len(px))
        X, Y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
        d = (q[1, 1] - q[2, 1]) * (q[0, 0] - q[2, 0]) + (q[2, 0] - q[1, 0]) * (q[0, 1] - q[2, 1])
        if abs(d) < 1e-9:
            continue
        u = ((q[1, 1] - q[2, 1]) * (X - q[2, 0]) + (q[2, 0] - q[1, 0]) * (Y - q[2, 1])) / d
        v = ((q[2, 1] - q[0, 1]) * (X - q[2, 0]) + (q[0, 0] - q[2, 0]) * (Y - q[2, 1])) / d
        on = (u > -.04) & (v > -.04) & (u + v < 1.04)
        px[y0:y1, x0:x1, :3][on] = np.minimum(px[y0:y1, x0:x1, :3][on], .045)
        n += 1
    mg.log(f'{n} faces inside mouths and eyes painted black')
    return px


def maps():
    """Second half of B.bake: colour, ORM, normal, emissive. `-- maps color` redoes one of them."""
    HI, LO = bpy.data.objects[ID + '_high'], bpy.data.objects[ID]
    off = np.array(json.loads(LO['cn_off']))
    base = co(LO)
    for o in (HI, LO):
        set_co(o, co(o) + np.outer(off[get_attr(o, 'mg_part')], (1, 0, 0)))
    cage = mg.util.dup(LO, 'cage')
    set_co(cage, co(cage) + normals(LO) * get_attr(LO, 'mg_ext')[:, None])
    cage.hide_render = True
    sc = B.cycles(3)
    bk = sc.render.bake
    bk.target, bk.use_selected_to_active, bk.use_cage, bk.cage_object = 'IMAGE_TEXTURES', True, True, cage
    bk.margin, bk.margin_type, bk.use_clear, bk.max_ray_distance, bk.normal_space, bk.normal_g = 12, 'EXTEND', True, 0.0, 'TANGENT', 'POS_Y'
    LO.data.materials.clear()
    mat = bpy.data.materials.new(ID)
    if not mat.node_tree:
        mat.use_nodes = True
    LO.data.materials.append(mat)
    HI.hide_render = LO.hide_render = False
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = tex
    ms = [m for m in HI.data.materials if m]
    imgs = {}
    for m in ms:                                                           # the blend file may be older than EMIT
        q = B._principled(m).inputs['Emission Strength']
        q.default_value = EMIT if q.default_value > 0 and B._principled(m).inputs['Emission Color'].links else 0
    for what, kind in (('color', 'EMIT'), ('orm', 'EMIT'), ('normal', 'NORMAL'), ('emissive', 'EMIT')):
        im = bpy.data.images.new(f'{ID}_{what}', TEXTURE, TEXTURE, alpha=False)
        im.colorspace_settings.name = 'sRGB' if what in ('color', 'emissive') else 'Non-Color'
        tex.image = im
        back = B._route(ms, what, .55, .22, EMIT) if kind == 'EMIT' else (lambda: None)
        mg.util.select([HI, LO], LO)
        bpy.ops.object.bake(type=kind)
        back()
        if what == 'color':
            px = np.empty(TEXTURE * TEXTURE * 4, np.float32)
            im.pixels.foreach_get(px)
            im.pixels.foreach_set(blacken(px.reshape(TEXTURE, TEXTURE, 4), LO, HI).ravel())
            im.update()
        im.filepath_raw, im.file_format = str(WORK / f'{ID}_{what}.png'), 'PNG'
        im.save()
        imgs[what] = im
        mg.log(f'baked {what} {TEXTURE}px')
    set_co(LO, base)
    mg.util.remove([cage, HI])
    LO.data.attributes.remove(LO.data.attributes['mg_ext'])
    B.gltf_material(mat, imgs, EMIT)
    LO.data.validate()
    for o in [o for o in bpy.data.objects if o != LO]:
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.outliner.orphans_purge(do_recursive=True)


def rig():
    import cantor_anim
    cantor_anim.rig(sys.modules[__name__])


# --- reviews ---------------------------------------------------------------------------------------------------------
def on_cpu(samples=10):
    """Eevee takes the GPU that the desktop needs: the same preview scenes, rendered by Cycles on half of the CPU."""
    make = V._scene

    def scene(name, w, h, _=24, transparent=False):
        half = B.cycles().render.threads
        sc = make(name, w, h, _, transparent)
        sc.render.engine, sc.render.threads_mode, sc.render.threads = 'CYCLES', 'FIXED', half
        c = sc.cycles
        c.device, c.samples, c.use_adaptive_sampling, c.max_bounces = 'CPU', samples, False, 1
        c.use_denoising, c.denoiser, c.denoising_use_gpu = True, 'OPENIMAGEDENOISE', False
        return sc
    V._scene = scene


def views(snap, out, k=1.0, yaws=(20, 110, 200, -40), close=True, mid=1.1):
    """Four sides at the pitch of the game, and two close-ups."""
    w, h, view = 1600, 800, 3.55 * k
    sc = V._scene('views', w, h)
    V._rig_lights(sc)
    V._ground(sc)
    rows = []
    step = 3.75 * k
    for i, a in enumerate(yaws[:2]):
        V._put(sc, snap, (i - .5) * step, a)
    V._camera(sc, (0, 0, mid * k * .72), ortho=view)
    rows.append(V._render(sc))
    sc = V._scene('views2', w, h)
    V._rig_lights(sc)
    V._ground(sc)
    for i, a in enumerate(yaws[2:]):
        V._put(sc, snap, (i - .5) * step, a)
    V._camera(sc, (0, 0, mid * k * .72), ortho=view)
    rows.append(V._render(sc))
    if close:
        ims = []
        for a, z, v in ((20, 1.75, 1.7), (-30, 1.5, 1.7)):
            sc = V._scene(f'close{a}', w // 2, h)
            V._rig_lights(sc)
            V._ground(sc)
            V._put(sc, snap, 0, a)
            V._camera(sc, (0, -.3 * k, z * k), pitch=30, ortho=v * k)
            ims.append(V._render(sc))
        rows.append(np.concatenate(ims, 1))
    V._save(np.concatenate(rows, 0), out)


def peek():
    """The high mesh with its materials, before anything is baked."""
    on_cpu(8)
    P = mg.Parts.load()
    for p in P:
        o = p['high']
        set_attr(o, 'mg_pos', co(o))
        set_attr(o, 'mg_ao', np.full(len(o.data.vertices), .85))
    views([(p['high'].data, p['high'].matrix_world.copy()) for p in P], WORK / 'peek.png')


def look():
    on_cpu(12)
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    V._pose(arm, 'idle', 0)
    views(V._snap(ms), WORK / 'look.png', UNIT)


def poses():
    import cantor_anim
    cantor_anim.poses(sys.modules[__name__])


if __name__ == '__main__':
    want = mg.util.args()
    WORK.mkdir(parents=True, exist_ok=True)
    if want and want[0] in ('peek', 'look', 'poses'):                     # reviews change nothing
        if want[0] == 'peek':
            bpy.ops.wm.open_mainfile(filepath=str(WORK / 'high.blend'))
        dict(peek=peek, look=look, poses=poses)[want[0]]()
    else:
        mg.run(dict(high=high, low=low, maps=maps, rig=rig), WORK)
        if 'peek' in want:                                                 # one turn in the queue: `-- high peek`
            peek()
