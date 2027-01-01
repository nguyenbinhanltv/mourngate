"""Scene reset and quick primitives. Everything returns an object whose mesh is in world space (identity matrix)."""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from . import noise
from .util import apply_mods, bake_transform, co, dup, join, new_obj, normals, set_co, set_mat, unit


def reset(fps=30, seed=1):
    """Empty file, metres, 30 fps. Returns a seeded numpy Generator."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps, sc.render.fps_base = fps, 1.0
    sc.unit_settings.system = 'METRIC'
    return rng(seed)


def rng(seed):
    return np.random.default_rng(seed)


def collection(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


# --- curves ----------------------------------------------------------------------------------------------------------
def spline(pts, n, closed=False):
    """Catmull-Rom through pts (m,k), resampled to n points evenly by arc length."""
    p = np.asarray(pts, float)
    if p.ndim == 1:
        p = p[:, None]
    m = len(p)
    if m == 2 and not closed:
        dense = p[0] + (p[1] - p[0]) * np.linspace(0, 1, 64)[:, None]
    else:
        idx = np.arange(m if closed else m - 1)
        g = (lambda i: p[i % m]) if closed else (lambda i: p[np.clip(i, 0, m - 1)])
        t = np.linspace(0, 1, 24, endpoint=False)[:, None, None]
        a, b, c, d = g(idx - 1), g(idx), g(idx + 1), g(idx + 2)
        q = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)
        dense = q.transpose(1, 0, 2).reshape(-1, p.shape[1])
        dense = np.vstack([dense, p[:1] if closed else p[-1:]])
    k = min(3, p.shape[1])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(dense[:, :k], axis=0), axis=1) + 1e-12)])
    u = np.linspace(0, s[-1], n, endpoint=not closed)
    return np.stack([np.interp(u, s, dense[:, i]) for i in range(p.shape[1])], 1)


def _frames(path, up=None, closed=False):
    """Parallel-transport frames: tangent T, side A, normal B."""
    d = np.roll(path, -1, 0) - np.roll(path, 1, 0) if closed else np.gradient(path, axis=0)
    T = unit(d)
    ref = np.array(up if up is not None else ([0, -1, 0] if abs(T[0][1]) < 0.8 else [0, 0, 1]), float)
    A = np.empty_like(T)
    for i, t in enumerate(T):
        a = np.cross(ref, t)
        A[i] = a / max(np.linalg.norm(a), 1e-6)
        ref = np.cross(t, A[i])
    return T, A, np.cross(T, A)


def _skin(rings, closed_u=False, caps=True):
    """Quads between rings (n rings of m points)."""
    n, m = len(rings), len(rings[0])
    v = np.concatenate(rings)
    f = []
    for i in range(n if closed_u else n - 1):
        a, b = i * m, ((i + 1) % n) * m
        for j in range(m):
            k = (j + 1) % m
            f.append((a + j, a + k, b + k, b + j))
    if caps and not closed_u:
        f.append(tuple(range(m - 1, -1, -1)))
        f.append(tuple((n - 1) * m + j for j in range(m)))
    return v, f


def tube(name, pts, radii, seg=14, sub=None, up=None, caps=True, closed=False, section=None, twist=0.0, mat=None):
    """Tube along a smooth path. radii: one per point, or (side, front) pairs for flattened limbs. Rounded ends.

    section: optional (m,2) unit outline instead of a circle. twist: total degrees along the path.
    tube('arm', [(.2,0,1.5),(.5,0,1.2),(.6,-.1,.9)], [.07,.05,.04])
    """
    pts = np.asarray(pts, float)
    r = np.asarray(radii, float)
    if r.ndim == 0:
        r = np.full(len(pts), float(r))
    if r.ndim == 1:
        r = np.stack([r, r], 1)
    n = sub or max(8, len(pts) * 6)
    q = spline(np.hstack([pts, r]), n, closed)
    path, rad = q[:, :3], np.maximum(q[:, 3:], 1e-4)
    if caps and not closed and section is None:   # hemispherical ends
        T0, T1 = unit(path[1] - path[0]), unit(path[-1] - path[-2])
        k = np.array([0.98, 0.75, 0.4])
        s = np.sqrt(1 - k * k)
        m0, m1 = rad[0].min(), rad[-1].min()
        path = np.vstack([path[0] - T0 * m0 * k[:, None], path, path[-1] + T1 * m1 * k[::-1, None]])
        rad = np.vstack([rad[0] * s[:, None], rad, rad[-1] * s[::-1, None]])
    T, A, B = _frames(path, up, closed)
    if section is None:
        a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
        section = np.stack([np.cos(a), np.sin(a)], 1)
    section = np.asarray(section, float)
    rings = []
    for i in range(len(path)):
        w = math.radians(twist) * i / max(len(path) - 1, 1)
        c, s = math.cos(w), math.sin(w)
        x = section[:, 0] * c - section[:, 1] * s
        y = section[:, 0] * s + section[:, 1] * c
        rings.append(path[i] + np.outer(x * rad[i, 0], A[i]) + np.outer(y * rad[i, 1], B[i]))
    v, f = _skin(rings, closed, caps)
    return _fix(new_obj(name, v, f, mat))


capsule_chain = tube


def _fix(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def ball(name, loc, radii, rot=(0, 0, 0), seg=24, mat=None):
    """Ellipsoid. radii: number or (x, y, z). rot in degrees."""
    r = (radii,) * 3 if np.isscalar(radii) else radii
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg * 2 // 3, radius=1)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    if mat:
        me.materials.append(mat)
    return place(ob, loc, rot, r)


def box(name, loc, size, rot=(0, 0, 0), taper=1.0, cuts=0, mat=None):
    """Box centred at loc; taper scales the top."""
    x, y, z = np.asarray(size, float) / 2
    t = taper
    v = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x * t, -y * t, z), (x * t, -y * t, z), (x * t, y * t, z), (-x * t, y * t, z)]
    ob = new_obj(name, v, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat, smooth=False)
    if cuts:
        m = ob.modifiers.new('s', 'SUBSURF')
        m.subdivision_type, m.levels, m.render_levels = 'SIMPLE', cuts, cuts
        apply_mods(ob)
    return place(ob, loc, rot)


def place(ob, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    """Apply scale, rotation (degrees XYZ), translation to the mesh."""
    s = (scale,) * 3 if np.isscalar(scale) else scale
    ob.matrix_world = Matrix.LocRotScale(Vector(loc), Euler([math.radians(a) for a in rot]), Vector(s)) @ ob.matrix_world
    return bake_transform(ob)


def lathe(name, profile, seg=40, wobble=0.0, seed=0, smooth_profile=True, thick=0.0, n=None, loc=(0, 0, 0), rot=(0, 0, 0), mat=None):
    """Spin (radius, z) points around Z. thick > 0 makes an open shell (bell, bowl). wobble = metres of uneven radius."""
    p = np.asarray(profile, float)
    p = spline(p, n or max(24, len(p) * 6)) if smooth_profile else p
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    ring = np.stack([np.cos(a), np.sin(a)], 1)
    rings = []
    for r, z in p:
        q = np.column_stack([ring * max(r, 1e-4), np.full(seg, z)])
        if wobble:
            q[:, :2] *= (1 + noise.fbm(q, 3 / max(p[:, 0].max(), 0.05), 2, seed) * wobble / max(r, 0.02))[:, None]
        rings.append(q)
    v, f = _skin(rings, False, caps=thick == 0)
    ob = _fix(new_obj(name, v, f, mat))
    if thick:
        solidify(ob, thick, -1)
    return place(ob, loc, rot)


def solidify(ob, thick, offset=0.0):
    m = ob.modifiers.new('sol', 'SOLIDIFY')
    m.thickness, m.offset, m.use_even_offset, m.use_quality_normals = thick, offset, False, True
    return apply_mods(ob)


def extrude(name, outline, path, scale=1.0, twist=0.0, up=None, sub=None, smooth_path=True, mat=None):
    """Sweep a 2D outline [(side, front)...] in metres along a path. scale: number or one per path point (taper)."""
    k = np.ones(len(path)) * scale
    return tube(name, path, np.stack([k, k], 1), sub=sub or (max(8, len(path) * 6) if smooth_path else len(path)), up=up, section=outline, twist=twist, mat=mat)


def bend_xz(ob, around_z=0.0, around_x=0.0):
    """Curl a flat plate that lies in XZ (normal -Y). Values are 1/radius; positive curls the rims back (+Y)."""
    p = co(ob)
    for axis, k in ((0, around_z), (2, around_x)):
        if abs(k) > 1e-6:
            a = p[:, axis] * k
            r = 1 / k + p[:, 1] * -1
            p[:, axis], p[:, 1] = np.sin(a) * r, 1 / k - np.cos(a) * r
    set_co(ob, p)
    return ob


def plate(name, outline, thick=0.012, voxel=None, curl=(0, 0), bevel=0.004, seed=0, wobble=0.004, loc=(0, 0, 0), rot=(0, 0, 0), mat=None):
    """Hammered plate from a 2D outline [(x, z)...], facing -Y. curl = (around z, around x) as 1/radius in 1/m.

    Dense result (voxel remesh), ready for sculpting: plate('tasset', [(-.1,.15),(.1,.15),(.12,-.1),(0,-.2),(-.12,-.1)], curl=(3,1))
    """
    from .sculpt import displace, remesh, smooth
    o = np.asarray(outline, float)
    vx = voxel or max(thick / 2.2, np.ptp(o, axis=0).max() / 120)
    v = [(x, y, z) for y in (-thick / 2, thick / 2) for x, z in o]
    n = len(o)
    f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)]
    ob = _fix(new_obj(name, v, f, mat))
    remesh(ob, vx)
    if bevel:
        smooth(ob, max(1, int((bevel / vx) ** 2)), 0.6)
    if wobble:
        displace(ob, wobble, 1.2 / max(np.ptp(o), 0.05) * 3, 2, seed, vector=True)
    bend_xz(ob, *curl)
    return place(ob, loc, rot)


# --- cloth -----------------------------------------------------------------------------------------------------------
def cloth(name, curves, closed=False, res=(96, 40), folds=7, fold_amp=0.03, fold_top=0.15, torn=0.12, rips=4, holes=0, thick=0.012, seed=0, jag=1.0, mat=None):
    """Hanging cloth lofted through `curves` (top to bottom; each a list of 3D points). closed=True for robes and skirts.

    folds: count across the width; fold_amp grows from fold_top (share at the top) to full at the hem, along the sheet normal.
    torn: ragged hem depth as a share of the length; rips: number of deep V tears; holes: moth holes.
    cloth('cape', [shoulder_line, back_line, hem_line], folds=6, torn=.2)
    """
    r = rng(seed)
    nu, nv = res
    C = np.stack([spline(c, nu, closed) for c in curves])           # (k, nu, 3)
    if len(C) == 2:
        C = np.stack([C[0], (C[0] + C[1]) / 2, C[1]])
    k = len(C)
    u = np.linspace(0, 1, nu, endpoint=not closed)
    ring = np.stack([np.cos(u * 2 * np.pi), np.sin(u * 2 * np.pi), np.zeros(nu)], 1) * 0.5 if closed else np.stack([u * 1.5, np.zeros(nu), np.zeros(nu)], 1)
    ragged = noise.fbm(ring, 6 * jag, 3, seed, kind='billow') * 0.65 + noise.fbm(ring, 22 * jag, 2, seed + 5, kind='billow') * 0.35
    hem = 1 - torn * ragged
    for _ in range(rips):
        c, w, d = r.random(), r.uniform(0.008, 0.03), r.uniform(1.0, 2.6) * torn
        du = np.abs(u - c)
        du = np.minimum(du, 1 - du) if closed else du
        hem = np.minimum(hem, 1 - np.clip(1 - du / w, 0, 1) ** 0.7 * min(d, 0.75))
    v = np.linspace(0, 1, nv)
    V = v[:, None] * hem[None, :]                                    # each column ends at its own hem
    s = V * (k - 1)
    i = np.clip(np.floor(s).astype(int), 0, k - 2)
    t = (s - i)[..., None]
    cols = np.arange(nu)[None, :].repeat(nv, 0)
    g = lambda j: C[np.clip(j, 0, k - 1), cols]
    a, b, c, d = g(i - 1), g(i), g(i + 1), g(i + 2)
    P = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)
    du = np.roll(P, -1, 1) - np.roll(P, 1, 1) if closed else np.gradient(P, axis=1)
    N = unit(np.cross(du, np.gradient(P, axis=0)))
    ph = r.uniform(0, 6.28, 3)
    warp = noise.fbm(np.column_stack([ring.repeat(1, 0) * 2]), 1.5, 2, seed + 9)[None, :] * 1.6 + noise.fbm(np.column_stack([np.zeros(nv), np.zeros(nv), v]), 1.6, 2, seed + 11)[:, None] * 0.9
    U = u[None, :] * 2 * np.pi
    f = np.sin(U * folds + ph[0] + warp) + 0.45 * np.sin(U * (folds * 2 + 1) + ph[1] - warp * 1.7) + 0.25 * np.sin(U * max(1, folds // 2) + ph[2])
    f = np.sign(f) * np.abs(f) ** 0.8
    P = P + N * (f * fold_amp * (fold_top + (1 - fold_top) * V ** 1.2))[..., None]
    fc = [(j * nu + m, j * nu + (m + 1) % nu, (j + 1) * nu + (m + 1) % nu, (j + 1) * nu + m) for j in range(nv - 1) for m in range(nu if closed else nu - 1)]
    pts = P.reshape(-1, 3)
    if holes:
        cen = pts[r.integers(nu * nv // 3, nu * nv, holes)]
        rad = r.uniform(0.015, 0.05, holes)
        jit = noise.fbm(pts, 30, 2, seed + 3) * 0.02
        dead = np.zeros(len(pts), bool)
        for q, w in zip(cen, rad):
            dead |= np.linalg.norm(pts - q, axis=1) + jit < w
        fc = [q for q in fc if not dead[list(q)].any()]
    ob = new_obj(name, pts, fc, mat)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.delete(bm, geom=[x for x in bm.verts if not x.link_faces], context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    return solidify(ob, thick) if thick else ob


# --- motifs ----------------------------------------------------------------------------------------------------------
def chain(name, pts, link=0.05, wire=0.008, seg=6, ring=12, jitter=8.0, seed=0, mat=None):
    """Forged chain along a path. link = inner length of a link, wire = bar radius."""
    r = rng(seed)
    pts = np.asarray(pts, float)
    L = np.linalg.norm(np.diff(spline(pts, 64), axis=0), axis=1).sum()
    n = max(2, int(L / (link * 0.92)))
    path = spline(pts, n + 1)
    T, A, B = _frames(path)
    a = np.linspace(0, 2 * np.pi, ring, endpoint=False)
    ob = []
    for i in range(n):
        c = (path[i] + path[i + 1]) / 2
        w = math.radians((i % 2) * 90 + r.uniform(-jitter, jitter) + 45)
        side = A[i] * math.cos(w) + B[i] * math.sin(w)
        loop = c + np.outer(np.cos(a) * (link / 2 + wire), T[i]) + np.outer(np.sign(np.sin(a)) * np.abs(np.sin(a)) ** 0.7 * link * 0.36, side)
        ob.append(tube(f'{name}_{i}', loop, wire * r.uniform(0.9, 1.15), seg=seg, sub=ring, closed=True, mat=mat))
    return join(ob, name)


def nail(name, loc, direction=(0, 0, 1), length=0.12, head=0.018, bend=0.12, seed=0, mat=None):
    """Hand-forged square nail. loc = where the head sits, direction = from the head to the point."""
    r = rng(seed)
    d = unit(direction)
    side = unit(np.cross(d, [0.3, 0.9, 0.2]))
    off = side * length * bend * r.uniform(-1, 1)
    sq = np.array([(1, .75), (.75, 1), (-.75, 1), (-1, .75), (-1, -.75), (-.75, -1), (.75, -1), (1, -.75)])
    p0 = np.asarray(loc, float)
    t = head * 0.42
    shank = tube(name + '_s', [p0, p0 + d * length * 0.55 + off, p0 + d * length], [t, t * 0.8, t * 0.12], sub=10, section=sq, twist=r.uniform(-25, 25), mat=mat)
    cap = tube(name + '_h', [p0 - d * head * 0.55, p0 - d * head * 0.25, p0 + d * head * 0.12], [head * 0.55, head, head * 0.8], sub=5, section=sq * (1, r.uniform(0.8, 1)), twist=r.uniform(-10, 10), mat=mat)
    return join([shank, cap], name)


def rope(name, pts, radius=0.015, strands=3, pitch=6.0, seg=7, mat=None):
    """Laid rope. pitch = turns per metre x radius-independent."""
    base = spline(np.asarray(pts, float), 8)
    L = np.linalg.norm(np.diff(base, axis=0), axis=1).sum()
    n = int(max(16, L / radius * 1.6))
    path = spline(np.asarray(pts, float), n)
    _, A, B = _frames(path)
    w = np.linspace(0, L * pitch * 2 * np.pi, n)
    ob = []
    for s in range(strands):
        a = w + s * 2 * np.pi / strands
        q = path + (A * np.cos(a)[:, None] + B * np.sin(a)[:, None]) * radius * 0.52
        ob.append(tube(f'{name}_{s}', q, radius * 0.56, seg=seg, sub=n, mat=mat))
    return join(ob, name)


def wax_drips(name, points, length=(0.04, 0.14), radius=(0.006, 0.014), seed=0, mat=None):
    """Drips that run down from each point (z decreases) and end in a bead."""
    r = rng(seed)
    ob = []
    for i, p in enumerate(np.asarray(points, float)):
        L, w = r.uniform(*length), r.uniform(*radius)
        q = [p + (0, 0, w), p - (0, 0, L * 0.35), p - (r.normal(0, w * .3), r.normal(0, w * .3), L * 0.8), p - (0, 0, L)]
        ob.append(tube(f'{name}_{i}', q, [w * 1.5, w * 0.75, w * 0.8, w * 1.25], seg=8, sub=10, mat=mat))
    return join(ob, name)


def candle(name, loc, radius=0.025, height=0.12, drips=5, seed=0, mat=None):
    """Half-burnt candle with a slumped rim and drips. loc = base centre."""
    r = rng(seed)
    p = np.asarray(loc, float)
    lean = np.array([*r.normal(0, radius * 0.25, 2), 0])
    top = p + lean + (0, 0, height)
    body = tube(name + '_b', [p, p + lean * 0.4 + (0, 0, height * 0.5), top], [radius * 1.25, radius, radius * 0.92], seg=14, sub=8, mat=mat)
    a = r.uniform(0, 6.28, drips)
    d = wax_drips(name + '_d', [top + (math.cos(x) * radius * 0.9, math.sin(x) * radius * 0.9, -radius * 0.2) for x in a], (height * 0.25, height * 0.85), (radius * 0.14, radius * 0.3), seed, mat)
    foot = ball(name + '_f', p + (0, 0, radius * 0.1), (radius * 1.9, radius * 1.7, radius * 0.35), seg=14, mat=mat)
    return join([body, d, foot], name)


def hand_lines(wrist, direction, palm=(0, 0, -1), size=0.19, curl=35.0, spread=8.0, side=1, thin=1.0, seed=0):
    """Middle lines and radii of what `hand` builds: w wrist, d to the knuckles, n out of the palm, s towards the thumb, then palm, four fingers and thumb as (points, radii)."""
    r = rng(seed)
    d = unit(direction)
    n = unit(np.asarray(palm, float) - d * np.dot(palm, d))
    s = np.cross(n, d) * side                                       # towards the thumb
    w = np.asarray(wrist, float)
    k = size
    flat = [w - d * k * .08, w + d * k * .2, w + d * k * .46], [(.15 * k * thin, .11 * k * thin), (.21 * k, .10 * k * thin), (.23 * k, .085 * k * thin)]
    fingers = []
    for i, (off, ln) in enumerate(((.17, .44), (.06, .50), (-.06, .46), (-.165, .36))):
        a = math.radians(spread) * (1.5 - i)
        fd = unit(d * math.cos(a) + s * math.sin(a))
        p = w + d * k * .45 + s * k * off
        q, ang = [p], 0.0
        for j, share in enumerate((.45, .32, .23)):
            ang += math.radians(curl * (0.75, 1.05, 0.8)[j] * r.uniform(0.85, 1.15))
            p = p + (fd * math.cos(ang) + n * math.sin(ang)) * ln * k * share
            q.append(p)
        fingers.append((q, np.array([.062, .055, .046, .028]) * k * (0.6 + 0.4 * thin)))
    p = w + d * k * .12 + s * k * .15
    c = math.radians(curl * 0.55)
    q = [p, p + (s * .7 + d * .6 + n * .3 * math.sin(c)) * k * .2, p + (s * .75 * math.cos(c) + d * 1.3 + n * (.3 + math.sin(c))) * k * .27]
    return dict(w=w, d=d, n=n, s=s, palm=flat, fingers=fingers, thumb=(q, np.array([.078, .06, .034]) * k))


def hand(name, wrist, direction, palm=(0, 0, -1), size=0.19, curl=35.0, spread=8.0, side=1, thin=1.0, seed=0, mat=None):
    """Bony hand. direction = wrist to knuckles; palm = where the palm faces; curl 0 open .. 95 fist. It knows nothing of a handle: a fist that holds one is laid round it by characters/grip.py.

    side = +1 left, -1 right (thumb side). thin < 1 for corpses.
    """
    h = hand_lines(wrist, direction, palm, size, curl, spread, side, thin, seed)
    ob = [tube(name + '_p', *h['palm'], seg=12, sub=8, up=h['n'], mat=mat)]
    ob += [tube(f'{name}_{i}', *f, seg=8, sub=12, mat=mat) for i, f in enumerate(h['fingers'])]
    ob.append(tube(name + '_t', *h['thumb'], seg=8, sub=10, mat=mat))
    return join(ob, name)


def skull(name, loc, size=0.21, yaw=0.0, pitch=0.0, jaw=True, seed=0, mat=None):
    """Quick skull (size = height), facing -Y at yaw 0, loc = centre of the cranium. Fuse with a voxel of about size / 45."""
    k = size / 0.21
    cut = []
    ob = [ball('c', (0, .02, .02), (.072, .088, .075)), ball('f', (0, -.045, -.022), (.055, .042, .055)), ball('br', (0, -.062, .012), (.058, .025, .017)),
          ball('z1', (.047, -.048, -.028), (.022, .03, .014), (0, 0, 20)), ball('z2', (-.047, -.048, -.028), (.022, .03, .014), (0, 0, -20)),
          box('t', (0, -.064, -.07), (.056, .034, .03), taper=1.15)]
    if jaw:
        ob.append(tube('j', [(.052, -.005, -.055), (.044, -.04, -.1), (0, -.078, -.112), (-.044, -.04, -.1), (-.052, -.005, -.055)], [.012, .015, .017, .015, .012]))
    from .sculpt import boolean, displace, fuse
    o = fuse(ob, 0.0045, name)
    for x in (-1, 1):
        cut.append(ball('e', (x * .029, -.088, -.012), (.0205, .032, .0185), (0, 0, x * 14)))
    cut.append(tube('n', [(0, -.1, -.03), (0, -.1, -.05)], [.005, .013], seg=8))
    boolean(o, cut)
    displace(o, 0.0022, 28, 3, seed)
    if mat:
        set_mat(o, mat)
    return place(o, loc, (-pitch, 0, yaw), k)


def mirror(ob, name=None, jitter=0.006, scale=0.03, seed=7):
    """Copy across X (left <-> right) with a slightly different size and shape, so the two sides never match."""
    r = rng(seed)
    c = dup(ob, name or ob.name + '_m')
    p = co(c) * (-1, 1, 1)
    if scale or jitter:
        cen = p.mean(0)
        p = cen + (p - cen) * (1 + r.uniform(-scale, scale, 3))
        if jitter:
            p += np.stack([noise.fbm(p, 5, 2, seed + 31 * i) for i in range(3)], 1) * jitter * 2
    set_co(c, p)
    c.data.flip_normals()
    return c


def deform(ob, fn):
    """fn(P (n,3), N (n,3)) -> new positions."""
    set_co(ob, fn(co(ob), normals(ob)))
    return ob


def taper(ob, axis=2, start=1.0, end=0.5):
    """Scale the cross-section from `start` at the low end of the axis to `end` at the high end."""
    p = co(ob)
    lo, hi = p[:, axis].min(), p[:, axis].max()
    k = start + (end - start) * (p[:, axis] - lo) / max(hi - lo, 1e-9)
    for i in range(3):
        if i != axis:
            c = p[:, i].mean()
            p[:, i] = c + (p[:, i] - c) * k
    set_co(ob, p)
    return ob


def bend(ob, degrees, axis=2, towards=(0, -1, 0)):
    """Bend an upright object: it leans more and more `towards` a direction with height."""
    p = co(ob)
    lo, hi = p[:, axis].min(), p[:, axis].max()
    L = max(hi - lo, 1e-9)
    t = unit(np.asarray(towards, float))
    k = math.radians(degrees) / L
    if abs(k) < 1e-6:
        return ob
    h = p[:, axis] - lo
    c = p[h < L * 0.1].mean(0)
    d = (p - c) @ t
    a = h * k
    r = 1 / k - d
    p += t * ((1 / k - r * np.cos(a)) - d)[:, None]
    p[:, axis] = lo + r * np.sin(a)
    set_co(ob, p)
    return ob
