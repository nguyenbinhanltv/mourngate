"""Small shared helpers: numpy mesh access, colours, logging, staged runs."""
import math
import pathlib
import sys
import time

import bpy
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[3]
_T0 = time.time()
_last = [_T0]


def log(*msg):
    now = time.time()
    print(f'[mg {now - _T0:6.1f}s +{now - _last[0]:5.1f}]', *msg, flush=True)
    _last[0] = now


def lin(c):
    """'#rrggbb' (sRGB) or an RGB tuple (already linear) -> linear RGB tuple."""
    if isinstance(c, str):
        h = c.lstrip('#')
        v = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in v)
    return tuple(c[:3])


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / ((b - a) or 1e-9), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


# --- mesh access -----------------------------------------------------------------------------------------------------
def co(obj):
    a = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.vertices.foreach_get('co', a)
    return a.reshape(-1, 3).astype(np.float64)


def set_co(obj, a):
    obj.data.vertices.foreach_set('co', np.asarray(a, np.float32).ravel())
    obj.data.update()


def normals(obj):
    a = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.vertex_normals.foreach_get('vector', a)
    return a.reshape(-1, 3).astype(np.float64)


def edges(obj):
    a = np.empty(len(obj.data.edges) * 2, np.int32)
    obj.data.edges.foreach_get('vertices', a)
    return a.reshape(-1, 2)


def tri_count(obj):
    n = len(obj.data.polygons)
    a = np.empty(n, np.int32)
    obj.data.polygons.foreach_get('loop_total', a)
    return int((a - 2).sum())


def bounds(objs):
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    p = np.concatenate([co(o) @ np.array(o.matrix_world.to_3x3()).T + np.array(o.matrix_world.translation) for o in objs if len(o.data.vertices)])
    return p.min(0), p.max(0)


def smooth_field(obj, f, it=1, lam=1.0):
    """Average a per-vertex field (n,) or (n,k) with its neighbours `it` times."""
    e = edges(obj)
    n = len(obj.data.vertices)
    deg = np.maximum(np.bincount(e.ravel(), minlength=n), 1).astype(np.float64)
    f = np.asarray(f, np.float64)
    one = f.ndim == 1
    f = f.reshape(n, -1).copy()
    i, j = e[:, 0], e[:, 1]
    for _ in range(it):
        for k in range(f.shape[1]):
            c = f[:, k]
            avg = (np.bincount(i, c[j], n) + np.bincount(j, c[i], n)) / deg
            f[:, k] = c + (avg - c) * lam
    return f[:, 0] if one else f


def set_attr(obj, name, a):
    """Store a per-vertex float (n,) or vector (n,3) attribute."""
    a = np.asarray(a, np.float32)
    me = obj.data
    old = me.attributes.get(name)
    if old:
        me.attributes.remove(old)
    at = me.attributes.new(name, 'FLOAT' if a.ndim == 1 else 'FLOAT_VECTOR', 'POINT')
    at.data.foreach_set('value' if a.ndim == 1 else 'vector', a.ravel())


def get_attr(obj, name):
    at = obj.data.attributes[name]
    n = len(at.data)
    if at.data_type == 'FLOAT_VECTOR':
        a = np.empty(n * 3, np.float32); at.data.foreach_get('vector', a); return a.reshape(-1, 3)
    if at.data_type in ('FLOAT_COLOR', 'BYTE_COLOR'):
        a = np.empty(n * 4, np.float32); at.data.foreach_get('color', a); return a.reshape(-1, 4)
    a = np.empty(n, np.int32 if at.data_type == 'INT' else np.float32); at.data.foreach_get('value', a); return a


# --- objects ---------------------------------------------------------------------------------------------------------
def new_obj(name, verts, faces, mat=None, smooth=True, coll=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(int(i) for i in f) for f in faces])
    me.validate()
    me.polygons.foreach_set('use_smooth', [smooth] * len(me.polygons))
    ob = bpy.data.objects.new(name, me)
    (coll or bpy.context.scene.collection).objects.link(ob)
    if mat:
        me.materials.append(mat)
    return ob


def select(objs, active=None):
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    bpy.context.view_layer.update()                                    # removed objects leave None entries behind until then
    for o in bpy.context.view_layer.objects:
        if o:
            o.select_set(False)
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


def set_mat(obj, mat):
    """One material on every face (clears the empty slots that booleans and joins leave behind)."""
    me = obj.data
    me.materials.clear()
    me.materials.append(mat)
    me.polygons.foreach_set('material_index', np.zeros(len(me.polygons), np.int32))
    me.update()
    return obj


def bake_transform(obj):
    """Move the object matrix into the mesh."""
    obj.data.transform(obj.matrix_world)
    if obj.matrix_world.determinant() < 0:
        obj.data.flip_normals()
    obj.matrix_world.identity()
    obj.data.update()
    return obj


def apply_mods(obj):
    """Replace the mesh by its evaluated version, drop the modifiers."""
    if not obj.modifiers:
        return obj
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    old = obj.data
    obj.modifiers.clear()
    obj.data = me
    me.name = obj.name
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return obj


def dup(obj, name=None):
    c = obj.copy()
    c.data = obj.data.copy()
    c.name = name or obj.name + '_c'
    bpy.context.scene.collection.objects.link(c)
    return c


def remove(objs):
    for o in (objs if isinstance(objs, (list, tuple)) else [objs]):
        me = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if isinstance(me, bpy.types.Mesh) and me.users == 0:
            bpy.data.meshes.remove(me)


def join(objs, name):
    """Join into a NEW object (the sources are removed). Material slots are kept."""
    objs = list(objs)
    if len(objs) > 1:
        select(objs)
        bpy.ops.object.join()
    objs[0].name = name
    objs[0].data.name = name
    return objs[0]


# --- staged runs -----------------------------------------------------------------------------------------------------
def args():
    return sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def run(stages, work_dir):
    """Run named stages in order, saving `<work_dir>/<stage>.blend` after each, so that every Blender job stays short.

    `-- bake` runs one stage (loading the file of the stage before it), `-- bake rig` two, no arguments runs all.
    """
    work = pathlib.Path(work_dir)
    work.mkdir(parents=True, exist_ok=True)
    names = list(stages)
    want = [a for a in args() if a in names] or names
    prev = None
    for n in want:
        i = names.index(n)
        if i == 0:
            from .scene import reset
            reset()
        elif prev != names[i - 1]:
            bpy.ops.wm.open_mainfile(filepath=str(work / f'{names[i - 1]}.blend'))
        log(f'stage {n}')
        stages[n]()
        if i < len(names) - 1:
            bpy.ops.wm.save_as_mainfile(filepath=str(work / f'{n}.blend'), compress=False)
        prev = n
        log(f'stage {n} done')


def deg(*a):
    return [math.radians(x) for x in a]
