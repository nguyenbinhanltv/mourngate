"""Low-poly, UV atlas, Cycles bakes and the final glTF material. All parts of an asset end in ONE mesh with ONE material."""
import os
import heapq
import json
import math
import pathlib

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

from .sculpt import finish, remesh, smooth
from .util import apply_mods, co, dup, edges, get_attr, join, log, normals, remove, select, set_attr, set_co, smooth_field, tri_count, unit


def cycles(samples=16, gpu=os.environ.get('MG_GPU') == '1'):
    """Cycles with few samples (needed after --factory-startup). On half of the CPU: baking on the GPU beside the browser
    checks starves the window server of the desktop. MG_GPU=1 is faster on a machine that does nothing else."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = max(2, (os.cpu_count() or 4) // 2)
    if 'cycles' not in bpy.context.preferences.addons:
        import addon_utils
        addon_utils.enable('cycles')
    pr = bpy.context.preferences.addons['cycles'].preferences
    try:
        pr.compute_device_type = 'METAL'
        pr.get_devices()
        for d in pr.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU' if gpu else 'CPU'
    except TypeError:
        sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.use_denoising = False
    sc.cycles.max_bounces = 0
    if not sc.world:
        sc.world = bpy.data.worlds.new('w')
    return sc


class Parts(list):
    """The parts of one asset. Each keeps its own high mesh, triangle budget and binding rule."""

    def add(self, name, high, tris, bone=None, low=None, texel=1.0, voxel=None, cage=None, keep_loose=True, **bind):
        """high: object (or list, joined). tris: budget of the low part (ignored when `low` is given).

        bone: None = automatic weights, 'head' = rigid on one bone, ['chest', 'cape_1', ...] = only these bones.
        texel: >1 gives the part more texture. voxel: remesh the low first (closes gaps, merges layers).
        """
        if isinstance(high, (list, tuple)):
            high = join([apply_mods(h) for h in high], name)
        self.append(dict(name=name, high=high, tris=tris, bone=bone, low=low, texel=texel, voxel=voxel, cage=cage, keep_loose=keep_loose, **bind))
        return high

    def tag(self):
        """Survive a .blend save between stages: call before the end of the 'high' stage; read back with Parts.load()."""
        bpy.context.scene['mg_parts'] = json.dumps([{**p, 'high': p['high'].name, 'low': p['low'].name if p['low'] else None} for p in self])
        return self

    @classmethod
    def load(cls):
        out = cls()
        for p in json.loads(bpy.context.scene['mg_parts']):
            p['high'] = bpy.data.objects[p['high']]
            p['low'] = bpy.data.objects[p['low']] if p['low'] else None
            out.append(p)
        return out


def make_low(high, target_tris, voxel=None, keep_loose=False, min_loose=0.02):
    """Decimated copy of `high`: closed, triangulated, smooth-shaded. voxel remeshes first (merges layers, closes holes)."""
    lo = dup(apply_mods(high), high.name + '_low')
    lo.data.materials.clear()
    if voxel:
        remesh(lo, voxel)
        smooth(lo, 1)
    n = tri_count(lo)
    if n > target_tris:
        m = lo.modifiers.new('d', 'DECIMATE')
        m.ratio, m.use_collapse_triangulate = target_tris / n, True
        apply_mods(lo)
    bm = bmesh.new()
    bm.from_mesh(lo.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    if not keep_loose:
        _drop_islands(bm, min_loose)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(lo.data)
    bm.free()
    for a in [a.name for a in lo.data.attributes if a.name.startswith('mg_')]:
        lo.data.attributes.remove(lo.data.attributes[a])
    return lo


def _drop_islands(bm, share):
    bm.verts.ensure_lookup_table()
    seen, isl = set(), []
    for v in bm.verts:
        if v in seen:
            continue
        st, grp = [v], []
        seen.add(v)
        while st:
            x = st.pop()
            grp.append(x)
            for e in x.link_edges:
                o = e.other_vert(x)
                if o not in seen:
                    seen.add(o)
                    st.append(o)
        isl.append(grp)
    big = max(map(len, isl), default=0)
    dead = [v for g in isl if len(g) < big * share for v in g]
    if dead:
        bmesh.ops.delete(bm, geom=dead, context='VERTS')


def charts(ob, cone=72, min_faces=10, crease=0.35):
    """Grow face charts with similar normals, then merge crumbs into their neighbours. Returns a chart id per face."""
    me = ob.data
    n = len(me.polygons)
    N, A = np.empty(n * 3, np.float32), np.empty(n, np.float32)
    me.polygons.foreach_get('normal', N)
    me.polygons.foreach_get('area', A)
    N, A = N.reshape(-1, 3).astype(float), A.astype(float) + 1e-12
    lv = np.empty(n * 3, np.int64)
    me.loops.foreach_get('edge_index', lv)
    order = np.argsort(lv, kind='stable')
    nb = [[] for _ in range(n)]
    e, f = lv[order], order // 3
    same = np.nonzero(e[1:] == e[:-1])[0]
    vv = edges(ob)
    p = co(ob)
    elen = np.linalg.norm(p[vv[:, 0]] - p[vv[:, 1]], axis=1)
    for i in same:
        a, b, ln = int(f[i]), int(f[i + 1]), float(elen[e[i]])
        nb[a].append((b, ln))
        nb[b].append((a, ln))
    cid = np.full(n, -1)
    lim = math.cos(math.radians(cone))
    S = []
    for seed in np.argsort(-A):
        if cid[seed] >= 0:
            continue
        c = len(S)
        s = N[seed] * A[seed]
        heap = [(0.0, int(seed), int(seed))]
        while heap:
            _, x, frm = heapq.heappop(heap)
            if cid[x] >= 0:
                continue
            u = s / (np.sqrt(s @ s) + 1e-12)
            if x != seed and u @ N[x] < lim:
                continue
            cid[x] = c
            s = s + N[x] * A[x]
            for y, _ in nb[x]:
                if cid[y] < 0:
                    heapq.heappush(heap, (1 - u @ N[y] + crease * (1 - N[x] @ N[y]), y, x))
        S.append(s)
    # merge crumbs, smallest first
    cnt = np.bincount(cid, minlength=len(S)).astype(int)
    area = np.bincount(cid, A, len(S))
    med = np.median(area[cnt >= min_faces]) if (cnt >= min_faces).any() else area.max()
    member = [list(np.nonzero(cid == c)[0]) for c in range(len(S))]
    for it in range(3):
        for c in np.argsort(cnt):
            if cnt[c] == 0 or (cnt[c] >= min_faces and area[c] > med * 0.12):
                continue
            share = {}
            for x in member[c]:
                for y, ln in nb[x]:
                    if cid[y] != c:
                        share[cid[y]] = share.get(cid[y], 0) + ln
            best, val = -1, 0
            un = unit(S[c])
            for o, ln in share.items():
                k = ln * max(0.02, 0.55 + un @ unit(S[o]))
                if k > val:
                    best, val = o, k
            if best >= 0:
                cid[member[c]] = best
                member[best] += member[c]
                S[best] = S[best] + S[c]
                cnt[best] += cnt[c]
                area[best] += area[c]
                member[c], cnt[c] = [], 0
    return cid


def pack(tri, isl, margin=0.004, grid=320):
    """Bitmap packer (Blender's CONVEX / CONCAVE packers take 30-110 s here). tri (n,3,2) uv triangles, isl island id per triangle."""
    ids = np.unique(isl)
    shapes = []
    ang = np.radians(np.arange(0, 90, 5))
    for i in ids:
        t = tri[isl == i]
        p = t.reshape(-1, 2)
        ext = [np.ptp(p @ np.array([[math.cos(a), math.sin(a)], [-math.sin(a), math.cos(a)]]), axis=0) for a in ang]
        a = ang[int(np.argmin([e[0] * e[1] for e in ext]))]
        q = p @ np.array([[math.cos(a), math.sin(a)], [-math.sin(a), math.cos(a)]])
        if np.ptp(q[:, 1]) > np.ptp(q[:, 0]):
            q = q[:, ::-1] * (1, -1)                                    # lie flat (rotation, not a mirror)
        q -= q.min(0)
        shapes.append(q.reshape(-1, 3, 2))
    order = np.argsort([-np.prod(np.ptp(q.reshape(-1, 2), axis=0) + 1e-6) for q in shapes])
    area = sum(np.abs((q[:, 1, 0] - q[:, 0, 0]) * (q[:, 2, 1] - q[:, 0, 1]) - (q[:, 1, 1] - q[:, 0, 1]) * (q[:, 2, 0] - q[:, 0, 0])).sum() / 2 for q in shapes)
    pad = max(1, int(round(margin * grid)))
    bary = {}

    def mask(q, k):
        """Cells touched by the island at k cells per uv unit, grown by the margin."""
        q = q * k
        w, h = (np.ceil(q.reshape(-1, 2).max(0)).astype(int) + 1 + 2 * pad)
        m = np.zeros((h, w), bool)
        L = np.maximum(np.linalg.norm(q - np.roll(q, 1, 1), axis=2).max(1), 1e-6)
        for n in np.unique(np.minimum(np.ceil(L * 1.6), 400).astype(int)):
            sel = q[np.minimum(np.ceil(L * 1.6), 400).astype(int) == n]
            if n not in bary:
                u, v = np.meshgrid(np.arange(n + 1), np.arange(n + 1))
                o = u + v <= n
                bary[n] = np.stack([u[o], v[o], n - u[o] - v[o]], 1) / max(n, 1)
            pt = np.einsum('sb,nbc->nsc', bary[n], sel).reshape(-1, 2).astype(int) + pad
            m[pt[:, 1], pt[:, 0]] = True
        g = m.copy()
        for dx in range(-pad, pad + 1):
            for dy in range(-pad, pad + 1):
                if dx or dy:
                    g |= np.roll(np.roll(m, dy, 0), dx, 1)
        return g

    def attempt(k):
        N = grid
        occ = np.zeros((N, N), np.float32)
        F = None
        out = {}
        for i in order:
            g = mask(shapes[i], k)
            best = None
            if F is None:
                F = np.fft.rfft2(occ)
            for rot in (0, 1):
                m = g if rot == 0 else np.rot90(g)
                h, w = m.shape
                if h > N or w > N:
                    continue
                hit = np.fft.irfft2(F * np.conj(np.fft.rfft2(m.astype(np.float32), (N, N))), (N, N))[:N - h + 1, :N - w + 1]
                free = hit < 0.5
                r = np.nonzero(free.any(1))[0]
                if len(r):
                    y, x = int(r[0]), int(np.argmax(free[r[0]]))
                    if best is None or y + h * 0.5 < best[0]:
                        best = (y + h * 0.5, x, y, rot, m)
            if best is None:
                return None
            _, x, y, rot, m = best
            occ[y:y + m.shape[0], x:x + m.shape[1]] += m
            F = None
            out[i] = (x, y, rot, g.shape)
        return out
    lo, hi, best = 0.0, grid / math.sqrt(area), None
    k = hi * 0.74
    for _ in range(6):
        r = attempt(k)
        if r:
            lo, best = k, (k, r)
        else:
            hi = k
        k = (lo + hi) / 2 if lo else k * 0.85
        if best and hi / lo < 1.03:
            break
    if not best:
        return None
    k, r = best
    res = np.empty_like(tri)
    for j, i in enumerate(ids):
        x, y, rot, (h, w) = r[j]
        q = shapes[j] * k + pad
        if rot:                                                         # np.rot90 of the mask: (px, py) -> (py, w - px)
            q = np.stack([q[..., 1], w - q[..., 0]], -1)
        res[isl == i] = (q + (x, y)) / grid
    return res


def _uv_bad(cid, tri, A):
    """Charts whose unwrap failed (closed or knotted pieces): very uneven density or folded over."""
    d1, d2 = tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
    s = (d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]) / 2
    n = cid.max() + 1
    tot = np.maximum(np.bincount(cid, A, n), 1e-12)
    dens = np.bincount(cid, np.abs(s), n) / tot
    r = np.abs(s) / np.maximum(A * dens[cid], 1e-15)
    off = np.bincount(cid, A * ((r > 6) | (r < 1 / 12)), n) / tot
    pos = np.bincount(cid, np.where(s > 0, np.abs(s), 0), n) / np.maximum(np.bincount(cid, np.abs(s), n), 1e-15)
    many = np.bincount(cid, minlength=n) > 1
    return np.nonzero(many & ((off > 0.2) | (np.minimum(pos, 1 - pos) > 0.08) | (dens < 1e-9)))[0]


def uv_atlas(lo, texel=None, margin=0.006, cone=72, mode='charts', ao=None, want=0.46):
    """_atlas(); when a few huge charts pack badly (coverage below `want`) it retries with smaller charts and keeps the best."""
    best = (0, None)
    for c in ((cone, cone * 0.75, cone * 0.55) if mode == 'charts' else (cone,)):
        got = _atlas(lo, texel, margin, c, mode, ao)
        uv = np.empty(len(lo.data.loops) * 2, np.float32)
        lo.data.uv_layers[0].uv.foreach_get('vector', uv)
        if got > best[0]:
            best = (got, uv)
        if got >= want:
            break
    lo.data.uv_layers[0].uv.foreach_set('vector', best[1])
    return best[0]


def _atlas(lo, texel=None, margin=0.006, cone=72, mode='charts', ao=None):
    """Large charts (seams between them), unwrap, equal density (times `texel` per part index), pack into 0..1. Returns coverage.

    ao: per-vertex AO; charts that nobody sees (inside of a robe) get down to 45 % density. mode 'smart' uses Blender's smart project and AABB packer instead (hard-surface kits with many flat faces).
    """
    select(lo)
    me = lo.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    me.uv_layers.new(name='UVMap')
    n = len(me.loops)
    vi, ei = np.empty(n, np.int32), np.empty(n, np.int64)
    me.loops.foreach_get('vertex_index', vi)
    me.loops.foreach_get('edge_index', ei)
    k = np.ones(n) if texel is None else np.asarray(texel, float)[get_attr(lo, 'mg_part')[vi]]

    def read():
        uv = np.empty(n * 2, np.float32)
        me.uv_layers[0].uv.foreach_get('vector', uv)
        return uv.reshape(-1, 3, 2).astype(float)

    def edit(fn):
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        fn()
        bpy.ops.object.mode_set(mode='OBJECT')
    if mode == 'charts':
        P = co(lo)[vi].reshape(-1, 3, 3)
        X = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
        A = np.linalg.norm(X, axis=1) / 2 + 1e-12
        cid = charts(lo, cone)
        for attempt in range(2):
            a, b = np.full(len(me.edges), 1 << 40), np.full(len(me.edges), -1)
            np.minimum.at(a, ei, np.repeat(cid, 3))
            np.maximum.at(b, ei, np.repeat(cid, 3))
            me.edges.foreach_set('use_seam', a != b)
            edit(lambda: bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=margin))
            uv = read()
            bad = _uv_bad(cid, uv, A)
            if not len(bad):
                break
            if attempt == 0:                                            # split the failed charts by normal, without merging
                fine = charts(lo, 50, 1)
                m = np.isin(cid, bad)
                _, sub = np.unique(cid[m] * (fine.max() + 1) + fine[m], return_inverse=True)
                cid[m] = cid.max() + 1 + sub
                cid = np.unique(cid, return_inverse=True)[1]
        for c in bad:                                                   # last resort: flat projection
            m = cid == c
            w = Vector(X[m].sum(0) + 1e-12).normalized()
            t = w.orthogonal().normalized()
            uv[m] = np.stack([P[m] @ np.array(t), P[m] @ np.array(w.cross(t))], -1)
        d1, d2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        ua = np.bincount(cid, np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]) / 2)
        uv *= (np.sqrt(np.bincount(cid, A) / np.maximum(ua, 1e-12))[cid] * k.reshape(-1, 3)[:, 0])[:, None, None]
        if ao is not None:
            seen = np.bincount(cid, A * np.asarray(ao)[vi].reshape(-1, 3).mean(1)) / np.bincount(cid, A)
            uv *= np.clip(0.3 + seen * 2.2, 0.45, 1)[cid][:, None, None]
        nc = len(np.unique(cid))
        log(f'{nc} uv charts, {len(bad)} flattened')
        packed = pack(uv, cid, margin) if nc <= 700 else None
        if packed is not None:
            uv = packed
    else:
        edit(lambda: bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=margin, area_weight=0.3, scale_to_bounds=False))
        uv = read() * k.reshape(-1, 3)[:, 0][:, None, None]
        packed = None
    me.uv_layers[0].uv.foreach_set('vector', uv.astype(np.float32).ravel())
    if packed is None:
        edit(lambda: (bpy.ops.uv.select_all(action='SELECT'), bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=margin, shape_method='AABB')))
        uv = read()
    d1, d2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    cover = float(np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]).sum() / 2)
    log(f'uv coverage {cover:.0%}')
    return cover


def vertex_ao(ob, samples=48, dist=0.6, ground=False, soften=2):
    """Bake Cycles AO of the assembled object (plus everything visible) to the point attribute mg_ao."""
    sc = cycles(samples)
    sc.world.light_settings.distance = dist
    for n in ('mg_ao',):
        if n in ob.data.attributes:
            ob.data.attributes.remove(ob.data.attributes[n])
    at = ob.data.color_attributes.new('mg_ao', 'FLOAT_COLOR', 'POINT')
    ob.data.color_attributes.active_color = at
    if not ob.data.materials:
        ob.data.materials.append(bpy.data.materials.new('tmp'))
    pl = None
    if ground:
        bpy.ops.mesh.primitive_plane_add(size=30)
        pl = bpy.context.object
    select(ob)
    sc.render.bake.target = 'VERTEX_COLORS'
    sc.render.bake.use_selected_to_active = False
    bpy.ops.object.bake(type='AO')
    a = get_attr(ob, 'mg_ao')[:, 0].astype(float)
    if soften:
        a = smooth_field(ob, a, soften, 0.7)
    a = np.clip(a, 0, 1)
    ob.data.attributes['mg_ao'].data.foreach_set('color', np.stack([a, a, a, np.ones_like(a)], 1).astype(np.float32).ravel())
    if pl:
        remove(pl)
    log(f'vertex AO, {len(a)} verts, mean {a.mean():.2f}')
    return a


def _principled(m):
    for n in m.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED':
            return n
    raise ValueError(f'{m.name}: no Principled BSDF')


def _route(mats, what, ao_mul, topdown, emit_max=1.0):
    """Temporarily output one channel as emission. Returns an undo function."""
    from .materials import G
    undo = []
    for m in mats:
        t = m.node_tree
        g, b = G(t), _principled(m)
        out = next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL')
        before = set(t.nodes)

        def src(name):
            s = b.inputs[name]
            return s.links[0].from_socket if s.links else (tuple(s.default_value)[:3] if s.type == 'RGBA' else s.default_value)
        if what == 'color':
            c = src('Base Color')
            ao = g.attr('mg_ao')
            nz = g.node('ShaderNodeSeparateXYZ', [g.node('ShaderNodeNewGeometry', out=1)], out=2)
            k = g.mul(g.lerp(ao_mul, 1.0, g.math('POWER', g.math('MAXIMUM', ao, 0.001), 1.15)), g.add(1.0, g.mul(nz, topdown)))
            c = g.mix(1.0, c, g.node('ShaderNodeCombineColor', [k, k, k]), 'MULTIPLY')
        elif what == 'orm':
            c = g.node('ShaderNodeCombineColor', [g.attr('mg_ao'), src('Roughness'), src('Metallic')])
        else:
            c = g.mix(1.0, src('Emission Color'), (b.inputs['Emission Strength'].default_value / emit_max,) * 3, 'MULTIPLY')
        e = g.node('ShaderNodeEmission', {'Color': c, 'Strength': 1.0})
        old = out.inputs[0].links[0].from_socket
        t.links.new(e, out.inputs[0])
        undo.append((t, out, old, before))

    def back():
        for t, out, old, keep in undo:
            t.links.new(old, out.inputs[0])
            for n in [n for n in t.nodes if n not in keep]:
                t.nodes.remove(n)
    return back


def bake(parts, name, out_dir, size=1024, ao_samples=48, ao_dist=0.6, ao_mul=0.65, topdown=0.16, color_samples=4, normal_samples=4,
         margin=None, ground=False, uv='charts', cone=72, uv_margin=None, separate=False, keep_high=False):
    """High parts -> one low mesh `name` with one UV atlas, textures <name>_color/_normal/_orm(/_emissive).png and the final material.

    Parts are pulled apart during the bake, so layers never bleed into each other; AO is computed before that, assembled.
    separate=True: the parts are independent props or kit pieces that share one atlas (AO per piece; split() cuts them apart again).
    ground=True adds a floor to the AO. uv: 'charts' (organic) or 'smart' (flat-faced kits). ao_mul: how much AO darkens the base colour; topdown: lighter tops and darker undersides (helps the iso camera).
    """
    out_dir = pathlib.Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    margin = margin or max(4, size // 128)
    lows, off, x0 = [], [], 0.0
    for i, p in enumerate(parts):
        h = apply_mods(p['high'])
        if not len(h.data.materials) or any(m is None for m in h.data.materials):
            raise ValueError(f"part {p['name']}: empty material slot, use mg.set_mat(obj, material)")
        if 'mg_edge' not in h.data.attributes:
            finish(h)
        set_attr(h, 'mg_pos', co(h))
        lo = p['low'] or make_low(h, p['tris'], p['voxel'], p['keep_loose'])
        hp = co(h)
        lo.data.calc_loop_triangles()
        bvh = BVHTree.FromPolygons([v.co for v in lo.data.vertices], [t.vertices for t in lo.data.loop_triangles])
        smp = hp[np.linspace(0, len(hp) - 1, min(len(hp), 2500)).astype(int)]
        d = np.array([(bvh.find_nearest(Vector(q))[3] or 0) for q in smp])
        ext = p['cage'] or float(np.percentile(d, 99.5) * 1.35 + 0.003)
        for o in (h, lo):
            o.data.attributes.new('mg_part', 'INT', 'POINT').data.foreach_set('value', np.full(len(o.data.vertices), i, np.int32))
        w = float(np.ptp(hp[:, 0]))
        off.append(x0 - hp[:, 0].min())
        x0 += w + 0.4
        set_attr(lo, 'mg_ext', np.full(len(lo.data.vertices), ext))
        lows.append(lo)
        log(f"part {p['name']}: high {tri_count(h)} low {tri_count(lo)} cage {ext * 1000:.0f} mm")
    HI = join([p['high'] for p in parts], name + '_high')
    LO = join(lows, name)
    HI.hide_render = False
    LO.hide_render = True
    off = np.array(off) * (6 if separate else 1)
    base_lo, base_hi = co(LO), co(HI)
    shift = lambda o, b: set_co(o, b + np.outer(off[get_attr(o, 'mg_part')], (1, 0, 0)))
    if separate:
        shift(HI, base_hi)
    vertex_ao(HI, ao_samples, ao_dist, ground)
    kd = KDTree(len(HI.data.vertices))
    for i, q in enumerate(base_hi if not separate else co(HI)):
        kd.insert(q, i)
    kd.balance()
    ao_hi = get_attr(HI, 'mg_ao')[:, 0]
    lo_p = base_lo if not separate else base_lo + np.outer(off[get_attr(LO, 'mg_part')], (1, 0, 0))
    ao_lo = np.array([np.mean([ao_hi[j] for _, j, _ in kd.find_n(q, 3)]) for q in lo_p])
    uv_atlas(LO, [p['texel'] for p in parts], uv_margin or max(0.003, 4 / size), cone, uv, ao_lo)
    shift(HI, base_hi)
    shift(LO, base_lo)
    cage = dup(LO, name + '_cage')
    set_co(cage, co(cage) + normals(LO) * get_attr(LO, 'mg_ext')[:, None])
    cage.hide_render = True
    sc = cycles(color_samples)
    bk = sc.render.bake
    bk.target, bk.use_selected_to_active, bk.use_cage, bk.cage_object = 'IMAGE_TEXTURES', True, True, cage
    bk.margin, bk.margin_type, bk.use_clear, bk.max_ray_distance = margin, 'EXTEND', True, 0.0
    bk.normal_space, bk.normal_g = 'TANGENT', 'POS_Y'
    LO.data.materials.clear()
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    LO.data.materials.append(mat)
    LO.hide_render = False
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = tex
    mats = [m for m in HI.data.materials if m]
    emax = max((_principled(m).inputs['Emission Strength'].default_value for m in mats), default=0)
    if sum(1 for _ in mats) == 0:
        raise ValueError('high parts have no material')
    imgs = {}
    jobs = [('color', 'EMIT', color_samples), ('orm', 'EMIT', color_samples), ('normal', 'NORMAL', normal_samples)]
    if emax > 0:
        jobs.append(('emissive', 'EMIT', color_samples))
    for what, kind, smp in jobs:
        im = bpy.data.images.new(f'{name}_{what}', size, size, alpha=False)
        im.colorspace_settings.name = 'sRGB' if what in ('color', 'emissive') else 'Non-Color'
        tex.image = im
        sc.cycles.samples = smp
        back = _route(mats, what, ao_mul, topdown, emax) if kind == 'EMIT' else (lambda: None)
        select([HI, LO], LO)
        bpy.ops.object.bake(type=kind)
        back()
        im.filepath_raw = str(out_dir / f'{name}_{what}.png')
        im.file_format = 'PNG'
        im.save()
        imgs[what] = im
        log(f'baked {what} {size}px')
    set_co(LO, base_lo)
    remove(cage)
    for a in ('mg_ext',):
        LO.data.attributes.remove(LO.data.attributes[a])
    if keep_high:
        set_co(HI, base_hi)
        HI.hide_render = True
    else:
        remove(HI)
    gltf_material(mat, imgs, emax)
    LO.data.validate()
    LO['mg_parts'] = json.dumps([{'name': p['name'], 'bone': p['bone']} | {k: p[k] for k in ('smooth', 'power') if k in p} for p in parts])
    log(f'low mesh {tri_count(LO)} triangles')
    return LO


def gltf_material(mat, imgs, emit=0.0):
    """Principled setup the glTF exporter understands: base colour, normal, ORM (R = AO via the glTF output group), emissive."""
    t = mat.node_tree
    t.nodes.clear()
    b, o = t.nodes.new('ShaderNodeBsdfPrincipled'), t.nodes.new('ShaderNodeOutputMaterial')
    t.links.new(b.outputs[0], o.inputs[0])

    def img(im):
        n = t.nodes.new('ShaderNodeTexImage')
        n.image = im
        return n.outputs[0]
    t.links.new(img(imgs['color']), b.inputs['Base Color'])
    if 'normal' in imgs:
        nm = t.nodes.new('ShaderNodeNormalMap')
        t.links.new(img(imgs['normal']), nm.inputs['Color'])
        t.links.new(nm.outputs[0], b.inputs['Normal'])
    if 'orm' in imgs:
        s = t.nodes.new('ShaderNodeSeparateColor')
        t.links.new(img(imgs['orm']), s.inputs[0])
        t.links.new(s.outputs[1], b.inputs['Roughness'])
        t.links.new(s.outputs[2], b.inputs['Metallic'])
        from io_scene_gltf2.blender.com.material_helpers import create_settings_group, get_gltf_node_name
        gr = bpy.data.node_groups.get(get_gltf_node_name()) or create_settings_group(get_gltf_node_name())
        gn = t.nodes.new('ShaderNodeGroup')
        gn.node_tree = gr
        t.links.new(s.outputs[0], gn.inputs['Occlusion'])
    if emit and 'emissive' in imgs:
        t.links.new(img(imgs['emissive']), b.inputs['Emission Color'])
        b.inputs['Emission Strength'].default_value = emit
    mat.use_backface_culling = True
    return mat


def split(LO, pivots=None):
    """Cut a baked mesh back into one object per part (kits, props): same material and atlas. pivots {name: (x, y, z)} moves the origin."""
    part = get_attr(LO, 'mg_part')
    out = []
    for i, m in enumerate(json.loads(LO['mg_parts'])):
        o = dup(LO, m['name'])
        o.data.name = m['name']
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.verts[j] for j in np.nonzero(part != i)[0]], context='VERTS')
        bm.to_mesh(o.data)
        bm.free()
        pv = (pivots or {}).get(m['name'])
        if pv is not None:
            set_co(o, co(o) - np.asarray(pv, float))
        o.data.attributes.remove(o.data.attributes['mg_part'])
        out.append(o)
    remove(LO)
    return out
