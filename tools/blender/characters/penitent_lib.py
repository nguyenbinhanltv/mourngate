"""Shared by penitent.py and penitent_weapons.py: modelling helpers and a bake that is split into short jobs."""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import mg  # noqa: E402
from mg import bake as B, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, set_attr, unit  # noqa: E402

MAPS = ('color', 'orm', 'normal', 'emissive')


# --- modelling helpers -----------------------------------------------------------------------------------------------
def loft(name, secs, seg=72, n=None, caps=True, mat=None, thick=0.0):
    """Closed form through rows (z, rx, ry_front, ry_back, cx, cy, p, dz_front). p = 2 ellipse, 3 boxy."""
    q = np.asarray([list(s) + [0, 0, 2.2, 0][len(s) - 4:] for s in secs], float)
    q = S.spline(q, n or max(24, len(q) * 7))
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    c, s = np.cos(a), np.sin(a)
    rings = []
    for z, rx, rf, rb, cx, cy, p, dz in q:
        e = 2 / max(p, 1.2)
        rings.append(np.stack([cx + rx * np.sign(c) * np.abs(c) ** e, cy + np.where(s < 0, rf, rb) * np.sign(s) * np.abs(s) ** e, z + dz * np.clip(-s, 0, 1) ** 1.5], 1))
    v, f = S._skin(rings, False, caps)
    ob = S._fix(mg.util.new_obj(name, v, f, mat))
    return S.solidify(ob, thick, -1) if thick else ob


def limb(name, a, b, secs, front=(0, -1, 0), seg=44, n=None, mat=None, k=1.0):
    """Loft along a -> b. Rows (t, side, front, back, p): t runs 0..1 and may leave that range."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    L = np.linalg.norm(b - a)
    d = (b - a) / L
    f = np.asarray(front, float)
    f = unit(f - d * (f @ d))
    x = np.cross(f, d)
    q = np.asarray([list(s) + [2.2][len(s) - 4:] for s in secs], float)
    q[:, 0] *= L
    q[:, 1:4] *= k
    q = S.spline(q, n or max(24, len(q) * 7))
    w = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    c, s = np.cos(w), np.sin(w)
    rings = []
    for t, rx, rf, rb, p in q:
        e = 2 / p
        rings.append(a + d * t + np.outer(np.sign(c) * np.abs(c) ** e * rx, x) + np.outer(np.where(s < 0, rf, rb) * np.sign(s) * np.abs(s) ** e, -f))
    v, fc = S._skin(rings, False, True)
    return S._fix(mg.util.new_obj(name, v, fc, mat))


def sheet(name, fn, nu=60, nv=24, thick=.012, mat=None):
    """Open plate from fn(U, V) -> (..., 3), U and V in 0..1."""
    U, W = np.meshgrid(np.linspace(0, 1, nu), np.linspace(0, 1, nv))
    p = fn(U, W).reshape(-1, 3)
    f = [(j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu - 1)]
    return S.solidify(mg.util.new_obj(name, p, f, mat), thick, 0)


def drape(name, rings, hem, relief, lay=None, res=(260, 96), thick=.012, mat=None):
    """Cloth lofted through closed rings (top to bottom, first point in front, on towards his left). Column u of 0..1 ends at the share hem(u) of the way.
    relief(P, u, V) -> metres along the outside normal, + = ridge, - = the bottom of a fold. lay(P) may move the finished grid (cloth lying on something).
    The relief is kept as mg_fold (0 crest .. 1 bottom of a fold), so that the paint knows where the dirt collects."""
    nu, nv = res
    C = np.stack([S.spline(c, nu, True) for c in rings])
    u, k = np.linspace(0, 1, nu, endpoint=False), len(C)
    V = np.linspace(0, 1, nv)[:, None] * hem(u)[None, :]
    s = V * (k - 1)
    i = np.clip(np.floor(s).astype(int), 0, k - 2)
    t = (s - i)[..., None]
    a, b, c, d = (C[np.clip(i + j, 0, k - 1), np.arange(nu)[None, :].repeat(nv, 0)] for j in (-1, 0, 1, 2))
    P = .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)
    if lay:
        P = lay(P)
    N = unit(np.cross(np.roll(P, -1, 1) - np.roll(P, 1, 1), np.gradient(P, axis=0)))
    N *= np.sign(np.sum(N * (P - P.mean((0, 1))), -1).mean())
    h = relief(P, u, V)
    P = P + N * h[..., None]
    f = [(j * nu + m, j * nu + (m + 1) % nu, (j + 1) * nu + (m + 1) % nu, (j + 1) * nu + m) for j in range(nv - 1) for m in range(nu)]
    ob = S._fix(mg.util.new_obj(name, P.reshape(-1, 3), f, mat))
    return S.solidify(ob, thick, 0), P.reshape(-1, 3), h.ravel()


def near_field(ob, pts, val, k=3):
    """Values of a point cloud at the vertices of ob, mean of the k nearest."""
    from mathutils.kdtree import KDTree
    kd = KDTree(len(pts))
    for i, q in enumerate(pts):
        kd.insert(q, i)
    kd.balance()
    return np.array([np.mean([val[j] for _, j, _ in kd.find_n(q, k)]) for q in co(ob)])


def ringline(c, rx, ry, n=18, front=1.0, dz=0.0):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False) - np.pi / 2
    return np.stack([c[0] + np.cos(a) * rx, c[1] + np.sin(a) * ry * np.where(np.sin(a) < 0, front, 1), c[2] + dz * np.cos(a) ** 2], 1)


def around(d, r, n=16, up=(0, 1, .1)):
    d = unit(d)
    a = unit(np.cross(d, up))
    b = np.cross(d, a)
    w = np.linspace(0, 2 * np.pi, n, endpoint=False)[:, None]
    return (np.cos(w) * a + np.sin(w) * b) * r


def paint(ob, mat, mask):
    """Second material on the faces whose centre gives mask(P, N) > .5 (dyed borders, emblems)."""
    me = ob.data
    c, nn = np.empty(len(me.polygons) * 3, np.float32), np.empty(len(me.polygons) * 3, np.float32)
    me.polygons.foreach_get('center', c)
    me.polygons.foreach_get('normal', nn)
    hit = np.asarray(mask(c.reshape(-1, 3).astype(float), nn.reshape(-1, 3))) > .5
    me.materials.append(mat)
    i = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', i)
    me.polygons.foreach_set('material_index', np.where(hit, len(me.materials) - 1, i).astype(np.int32))
    return ob


def plates(ob, voxel, seed, dents=5, wob=.004, amp=.0016, chips=0):
    """Forged look: voxel remesh, bent, dented, faintly uneven."""
    K.remesh(ob, voxel)
    K.smooth(ob, 2)
    K.displace(ob, wob, 3.2, 2, seed, vector=True)
    if dents:
        K.dent(ob, dents, (.03, .07), .085, seed)
    if chips:
        K.chip(ob, chips, (.008, .022), .4, seed)
    K.displace(ob, amp, 26, 3, seed + 1)
    return ob


def rivets(name, pts, nrm, r=.0065, mat=None):
    return mg.util.join([S.ball(f'{name}{i}', np.asarray(p) + np.asarray(q) * r * .25, (r, r, r), seg=8, mat=mat) for i, (p, q) in enumerate(zip(pts, nrm))], name)


def dome(c, rad, phi, psi, mm=1, k=1.0, pinch=0.0):
    """Patch of an ellipsoid for shoulder lames: phi 0 = up, 90 = outside; psi front to back."""
    def F(U, W):
        a, b = np.radians(phi[0] + (phi[1] - phi[0]) * W), np.radians(psi[0] + (psi[1] - psi[0]) * U)
        cb = np.cos(b) ** .72
        fl = 1 + pinch * W ** 3
        return np.stack([c[0] + mm * rad[0] * k * fl * cb * np.sin(a), c[1] + rad[1] * k * np.sin(b), c[2] + rad[2] * k * fl * cb * np.cos(a)], -1)
    return F


# --- bake in short jobs ----------------------------------------------------------------------------------------------
def split_bake(parts, name, work, size, ao_samples=40, ao_dist=.45, margin=None, want=.46):
    """First half of mg.bake: low meshes, AO, atlas, cage; everything stays in the .blend. The maps follow in jobs of their own (bake_maps),
    because all four in one job do not fit into the four minutes of the queue on a busy machine."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    from mathutils.kdtree import KDTree
    lows, off, x0 = [], [], 0.0
    for i, p in enumerate(parts):
        h = p['high']
        set_attr(h, 'mg_pos', co(h))
        lo = p['low'] or B.make_low(h, p['tris'], p['voxel'], p['keep_loose'])
        hp = co(h)
        lo.data.calc_loop_triangles()
        bvh = BVHTree.FromPolygons([v.co for v in lo.data.vertices], [t.vertices for t in lo.data.loop_triangles])
        d = np.array([(bvh.find_nearest(Vector(q))[3] or 0) for q in hp[np.linspace(0, len(hp) - 1, min(len(hp), 2000)).astype(int)]])
        ext = p['cage'] or float(np.percentile(d, 99.5) * 1.35 + 0.003)
        for o in (h, lo):
            o.data.attributes.new('mg_part', 'INT', 'POINT').data.foreach_set('value', np.full(len(o.data.vertices), i, np.int32))
        off.append(x0 - hp[:, 0].min())
        x0 += float(np.ptp(hp[:, 0])) + .4
        set_attr(lo, 'mg_ext', np.full(len(lo.data.vertices), ext))
        lows.append(lo)
        mg.log(f"{p['name']}: {mg.util.tri_count(h)} -> {mg.util.tri_count(lo)}, cage {ext * 1000:.0f} mm")
    HI, LO = mg.util.join([p['high'] for p in parts], name + '_high'), mg.util.join(lows, name)
    LO.hide_render = True
    B.vertex_ao(HI, ao_samples, ao_dist)
    kd = KDTree(len(HI.data.vertices))
    for i, q in enumerate(co(HI)):
        kd.insert(q, i)
    kd.balance()
    ao = get_attr(HI, 'mg_ao')[:, 0]
    B.uv_atlas(LO, [p['texel'] for p in parts], max(.003, 4 / size), 72, 'charts', np.array([np.mean([ao[j] for _, j, _ in kd.find_n(q, 3)]) for q in co(LO)]), want)
    set_attr(LO, 'mg_rest', co(LO))
    for o in (HI, LO):
        mg.util.set_co(o, co(o) + np.outer(np.array(off)[get_attr(o, 'mg_part')], (1, 0, 0)))
    cage = mg.util.dup(LO, name + '_cage')
    mg.util.set_co(cage, co(cage) + mg.util.normals(LO) * get_attr(LO, 'mg_ext')[:, None])
    cage.hide_render = True
    LO['mg_parts'] = json.dumps([{'name': p['name'], 'bone': p['bone']} | {k: p[k] for k in ('smooth', 'power') if k in p} for p in parts])
    mg.log('low mesh', mg.util.tri_count(LO), 'triangles')


EMIT = 2.6


def bake_maps(name, work, size, which, samples=3, ao_mul=.6, topdown=.18, ao_floor=0.0):
    """Second half: open the .blend of split_bake and bake the maps named on the command line.
    ao_floor lifts the AO channel only: the colour map already carries the shading, and the game multiplies all ambient light by AO again."""
    HI, LO, cage = (bpy.data.objects[name + x] for x in ('_high', '', '_cage'))
    sc = B.cycles(samples)
    bk = sc.render.bake
    bk.target, bk.use_selected_to_active, bk.use_cage, bk.cage_object = 'IMAGE_TEXTURES', True, True, cage
    bk.margin, bk.margin_type, bk.use_clear, bk.max_ray_distance = max(4, size // 128), 'EXTEND', True, 0.0
    bk.normal_space, bk.normal_g = 'TANGENT', 'POS_Y'
    LO.data.materials.clear()
    mat = bpy.data.materials.new(name + '_bake')
    if not mat.node_tree:
        mat.use_nodes = True
    LO.data.materials.append(mat)
    LO.hide_render = False
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = tex
    for what in which:
        im = bpy.data.images.new(f'{name}_{what}', size, size, alpha=False)
        im.colorspace_settings.name = 'sRGB' if what in ('color', 'emissive') else 'Non-Color'
        tex.image = im
        back = (lambda: None) if what == 'normal' else B._route([m for m in HI.data.materials if m], what, ao_mul, topdown, EMIT)
        mg.util.select([HI, LO], LO)
        bpy.ops.object.bake(type='NORMAL' if what == 'normal' else 'EMIT')
        back()
        if what == 'orm' and ao_floor:
            px = np.empty(len(im.pixels), np.float32)
            im.pixels.foreach_get(px)
            px[0::4] = ao_floor + (1 - ao_floor) * px[0::4]
            im.pixels.foreach_set(px)
            im.update()
        im.filepath_raw, im.file_format = str(work / f'{name}_{what}.png'), 'PNG'
        im.save()
        mg.log(f'baked {what} {size} px')


def baked_mesh(name, work):
    """The finished low mesh with its material, from the .blend of split_bake and the maps on disk."""
    LO = bpy.data.objects[name]
    mg.util.remove([bpy.data.objects[name + '_high'], bpy.data.objects[name + '_cage']])
    mg.util.set_co(LO, get_attr(LO, 'mg_rest'))
    for a in ('mg_ext', 'mg_rest'):
        LO.data.attributes.remove(LO.data.attributes[a])
    imgs = {}
    for w in ('color', 'orm', 'normal', 'emissive'):
        f = work / f'{name}_{w}.png'
        if f.exists():
            imgs[w] = bpy.data.images.load(str(f), check_existing=False)
            imgs[w].name = f'{name}_{w}'
            imgs[w].colorspace_settings.name = 'sRGB' if w in ('color', 'emissive') else 'Non-Color'
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    mg.util.set_mat(LO, B.gltf_material(mat, imgs, EMIT if 'emissive' in imgs else 0))
    LO.hide_render = False
    LO.data.validate()
    return LO
