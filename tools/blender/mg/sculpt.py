"""Sculpting on dense meshes with numpy. Masks are callables fn(P, N) -> 0..1 or arrays."""
import bmesh
import bpy
import numpy as np
from mathutils import Vector

from . import noise
from .util import apply_mods, co, join, normals, remove, set_attr, set_co, set_mat, smooth_field, smoothstep, unit


def _mask(m, p, n):
    return 1.0 if m is None else (m(p, n) if callable(m) else np.asarray(m))


def remesh(ob, voxel=0.01):
    """Voxel remesh in place (closed, even, watertight). Material slot 0 is kept."""
    m = ob.modifiers.new('r', 'REMESH')
    m.mode, m.voxel_size, m.use_smooth_shade = 'VOXEL', voxel, True
    return apply_mods(ob)


def fuse(objs, voxel=0.01, name=None, smooth_it=1, mat=None):
    """Union of overlapping closed shapes by voxel remesh. Sources are consumed. Parts thinner than 2 voxels vanish.

    mat: material of the result (default: the first one found on the sources).
    """
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    ob = join(objs, name or objs[0].name)
    mat = mat or next((m for m in ob.data.materials if m), None)
    if mat:
        set_mat(ob, mat)
    remesh(ob, voxel)
    if smooth_it:
        smooth(ob, smooth_it)
    return ob


def smooth(ob, it=2, amount=0.5, keep_volume=True, mask=None):
    p = co(ob)
    for _ in range(it):
        q = smooth_field(ob, p, 1, amount)
        if keep_volume:
            q = smooth_field(ob, q, 1, -amount * 1.03)
        p = q if mask is None else p + (q - p) * np.reshape(_mask(mask, p, normals(ob)), (-1, 1))
    set_co(ob, p)
    return ob


def displace(ob, amp=0.01, scale=6.0, octaves=4, seed=0, kind='fbm', mask=None, vector=False, stretch=(1, 1, 1), gain=0.5):
    """Noise displacement. vector=True shifts in 3D (breaks straight lines and symmetry), else along the normal.

    kind: fbm | ridged | billow | cells (cracked plates) | pits. stretch squeezes the noise per axis, e.g. (1,1,.2) = vertical streaks.
    """
    p, n = co(ob), normals(ob)
    q = p * np.asarray(stretch, float)
    if vector:
        d = np.stack([noise.fbm(q, scale, octaves, seed + 57 * i, gain) for i in range(3)], 1) * amp * 1.8
    else:
        if kind == 'cells':
            f1, f2, _ = noise.cells(q, scale, seed)
            h = np.minimum((f2 - f1) * 4, 1) - 1
        elif kind == 'pits':
            f1, _, cid = noise.cells(q, scale, seed)
            rr = np.clip((cid - 0.6) * 1.5, 0, 0.5)
            h = -np.clip(1 - (f1 + noise.fbm(q, scale * 3, 2, seed) * 0.12) / np.maximum(rr, 0.02), 0, 1) ** 0.7 * (rr > 0.05) * (0.4 + rr * 1.4)
        else:
            h = noise.fbm(q, scale, octaves, seed, gain, kind) * (1.6 if kind == 'fbm' else 1)
        d = n * (h * amp)[:, None]
    m = _mask(mask, p, n)
    set_co(ob, p + d * (m if np.isscalar(m) else np.reshape(m, (-1, 1))))
    return ob


def curvature(ob, radius=0.02):
    """Signed convexity per vertex at about `radius` metres: > 0 on edges, < 0 in creases (roughly -1..1)."""
    e = np.linalg.norm(np.diff(co(ob)[_edges(ob)], axis=1)[:, 0], axis=1).mean()
    it = int(np.clip((radius / max(e, 1e-5)) ** 2, 1, 60))
    p = co(ob)
    d = p - smooth_field(ob, p, it)
    n = unit(smooth_field(ob, normals(ob), min(it, 6)))
    return np.einsum('ij,ij->i', d, n) / (e * np.sqrt(it)) * 2.2


def _edges(ob):
    from .util import edges
    return edges(ob)


def chip(ob, count=40, size=(0.015, 0.05), depth=0.35, seed=0, mask=None):
    """Knock flat chips out of convex edges (stone, bone, old armour). size = chip radius range, depth = share of the radius."""
    r = np.random.default_rng(seed)
    p, n = co(ob), normals(ob)
    c = curvature(ob, float(np.mean(size)) * 0.6)
    w = np.clip(c - np.percentile(c, 80), 0, None) * _mask(mask, p, n)
    if w.sum() <= 0:
        return ob
    ns = unit(smooth_field(ob, n, 8))
    for i in r.choice(len(p), min(count, int((w > 0).sum())), replace=False, p=w / w.sum()):
        R = r.uniform(*size) * (0.6 + 0.8 * r.random())
        nn = unit(ns[i] + r.normal(0, 0.35, 3))
        near = np.nonzero(np.abs(p - p[i]).max(1) < R * 1.6)[0]
        q = p[near] - p[i]
        h = q @ nn + R * depth * r.uniform(0.5, 1.2)
        fall = 1 - smoothstep(0.8, 1.35, np.linalg.norm(q, axis=1) / R)
        p[near] -= nn * (np.maximum(h, 0) * fall)[:, None]
    set_co(ob, p)
    return ob


def dent(ob, count=12, size=(0.03, 0.09), depth=0.12, seed=0, mask=None):
    """Hammer marks and battle dents (metal, wax)."""
    r = np.random.default_rng(seed)
    p, n = co(ob), normals(ob)
    w = np.ones(len(p)) * _mask(mask, p, n)
    for i in r.choice(len(p), count, p=w / w.sum()):
        R = r.uniform(*size)
        q = np.linalg.norm(p - p[i], axis=1) / R
        near = q < 1
        p[near] -= n[i] * (R * depth * (1 - q[near] ** 2) ** 2)[:, None]
    set_co(ob, p)
    return ob


def cut(ob, point, normal, fill=True):
    """Remove everything on the side the normal points to."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    g = bm.verts[:] + bm.edges[:] + bm.faces[:]
    res = bmesh.ops.bisect_plane(bm, geom=g, plane_co=Vector(point), plane_no=Vector(normal), clear_outer=True)
    if fill:
        ed = [x for x in res['geom_cut'] if isinstance(x, bmesh.types.BMEdge)]
        bmesh.ops.triangle_fill(bm, use_beauty=True, edges=ed)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def boolean(ob, cutters, op='DIFFERENCE'):
    """Exact boolean with one or more closed cutters (consumed)."""
    cutters = cutters if isinstance(cutters, (list, tuple)) else [cutters]
    for c in cutters:
        m = ob.modifiers.new('b', 'BOOLEAN')
        m.operation, m.object, m.solver = op, c, 'EXACT'
    mat = next((m for m in ob.data.materials if m), None)
    apply_mods(ob)
    remove(list(cutters))
    if mat:
        set_mat(ob, mat)
    else:
        ob.data.materials.clear()
    return ob


def erode(ob, strength=1.0, scale=1.0, seed=0, chips=60):
    """Weathered stone: broken edges, pitting, layered recesses. scale 1 = blocks of about 1 m."""
    s = scale
    displace(ob, 0.012 * s * strength, 3 / s, 3, seed, vector=True)
    chip(ob, chips, (0.02 * s, 0.075 * s), 0.35 * strength, seed)
    displace(ob, 0.006 * s * strength, 9 / s, 4, seed + 1, 'ridged', stretch=(1, 1, 2.2))
    displace(ob, 0.009 * s * strength, 13 / s, 1, seed + 2, 'pits')
    displace(ob, 0.003 * s * strength, 30 / s, 3, seed + 3)
    return ob


def wrinkle(ob, amp=0.006, scale=10, direction=(0, 0, 1), seed=0, mask=None):
    """Long creases that run across `direction` (skin folds, leather, bark along the direction with a low scale)."""
    d = np.abs(unit(np.asarray(direction, float)))
    return displace(ob, amp, scale, 3, seed, 'ridged', mask, stretch=tuple(0.35 + 1.2 * d))


def finish(ob, voxel=None):
    """Prepare a high-poly part for materials and bakes: curvature attributes mg_edge / mg_cav."""
    if voxel:
        remesh(ob, voxel)
    a, b = curvature(ob, 0.008), curvature(ob, 0.03)
    c = np.maximum(a * 0.95, b * 0.8) - 0.11                          # gentle domes and dents are not edges
    set_attr(ob, 'mg_edge', np.clip(c * 1.8, 0, 1))
    set_attr(ob, 'mg_cav', np.clip(-np.minimum(a * 0.8, b) * 2.6, 0, 1))
    return ob
