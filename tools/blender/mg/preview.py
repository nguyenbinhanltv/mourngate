"""Eevee preview sheets at the game camera, and item icons."""
import math
import pathlib
import tempfile

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from .util import bounds, lin, log

LOOPS = ('idle', 'walk', 'run', 'stun')
PITCH, VFOV = 47.7, 30.0
CAM_DIST = 17.0                      # a 2 m figure is 15 % of the screen height


def _scene(name, w, h, samples=24, transparent=False):
    sc = bpy.data.scenes.new(name)
    r = sc.render
    r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage = 'BLENDER_EEVEE', w, h, 100
    r.film_transparent = transparent
    r.image_settings.file_format, r.image_settings.color_mode = 'PNG', 'RGBA'
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.view_settings.exposure = 0.6
    e = sc.eevee
    e.taa_render_samples = samples
    e.use_shadows = True
    e.use_raytracing = False
    e.use_fast_gi = True
    e.fast_gi_method = 'AMBIENT_OCCLUSION_ONLY'
    e.fast_gi_distance = 1.2
    return sc


def _light(sc, kind, color, power, rot=None, loc=None, size=None):
    d = bpy.data.lights.new('l', kind)
    d.color, d.energy = lin(color), power
    if kind == 'SUN':
        d.angle = math.radians(size or 3)
    elif size:
        if kind == 'AREA':
            d.size = size
        else:
            d.shadow_soft_size = size
    o = bpy.data.objects.new('l', d)
    sc.collection.objects.link(o)
    if rot:
        o.rotation_euler = [math.radians(a) for a in rot]
    if loc:
        o.location = loc
    return o


def _world(sc, color='#3d4f55', k=0.35):
    w = bpy.data.worlds.new('w')
    if not w.node_tree:
        w.use_nodes = True
    b = next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND')
    b.inputs[0].default_value = (*lin(color), 1)
    b.inputs[1].default_value = k
    sc.world = w


def _rig_lights(sc, key=7.5):
    """Cool key from the upper left of the screen, warm rim from behind right, dim blue fill."""
    _light(sc, 'SUN', '#b9c9cc', key, rot=(38, 0, -48), size=4)          # travels to the right, away from the camera and down
    _light(sc, 'SUN', '#ff9a45', 3.0, rot=(-81, 0, -40), size=5)         # low, so it grazes the figure and hardly touches the floor
    _world(sc, '#4a5c62', 0.9)


def _ground(sc, z=0.0, plain=False):
    from .materials import G
    me = bpy.data.meshes.new('g')
    s = 400 if plain else 40
    me.from_pydata([(-s, -s, z), (s, -s, z), (s, s, z), (-s, s, z)], [], [(0, 1, 2, 3)])
    o = bpy.data.objects.new('g', me)
    sc.collection.objects.link(o)
    m = bpy.data.materials.new('mg_ground')
    if not m.node_tree:
        m.use_nodes = True
    g = G(m.node_tree)
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    P = g.node('ShaderNodeNewGeometry', out=0)
    br = m.node_tree.nodes.new('ShaderNodeTexBrick')
    br.offset, br.squash = 0.5, 1.0
    for k, v in {'Vector': P, 'Color 1': '#454640', 'Color 2': '#33352f', 'Mortar': '#0c0d0b', 'Scale': 1.0, 'Mortar Size': 0.012, 'Brick Width': 0.75, 'Row Height': 0.75}.items():
        key = k if k in br.inputs else k.replace(' ', '')
        g.put(br.inputs[key], v)
    n = g.noise(P, 1.7, 6, 0.65)
    c = g.mix(g.step(n, 0.35, 0.7), g.mix(0.75, br.outputs[0], '#0f100d'), br.outputs[0])
    g.put(b.inputs['Base Color'], '#2b2d2b' if plain else c)
    g.put(b.inputs['Roughness'], 0.9 if plain else g.step(n, 0.35, 0.65, 0.5, 0.9))
    me.materials.append(m)
    return o


def _camera(sc, target, pitch=PITCH, dist=CAM_DIST, vfov=VFOV, ortho=None, yaw=0.0):
    d = bpy.data.cameras.new('c')
    d.sensor_fit = 'VERTICAL'
    if ortho:
        d.type, d.ortho_scale = 'ORTHO', ortho                          # height of the view in metres (sensor fit vertical)
    else:
        d.angle_y = math.radians(vfov)
    d.clip_end = 200
    o = bpy.data.objects.new('c', d)
    sc.collection.objects.link(o)
    p, y = math.radians(pitch), math.radians(yaw)
    back = Vector((math.sin(y) * math.cos(p), -math.cos(y) * math.cos(p), math.sin(p)))
    o.location = Vector(target) + back * dist
    o.rotation_euler = Euler((math.pi / 2 - p, 0, y))
    sc.camera = o
    return o


def _render(sc):
    f = pathlib.Path(tempfile.gettempdir()) / f'mg_{sc.name}_{id(sc)}.png'
    sc.render.filepath = str(f)
    bpy.ops.render.render(write_still=True, scene=sc.name)
    im = bpy.data.images.load(str(f))
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    f.unlink()
    return a.reshape(h, w, 4)[::-1]


def _save(a, path):
    h, w = a.shape[:2]
    im = bpy.data.images.new('out', w, h, alpha=True)
    im.pixels.foreach_set(np.ascontiguousarray(a[::-1], np.float32).ravel())
    im.filepath_raw, im.file_format = str(path), 'PNG'
    pathlib.Path(path).parent.mkdir(parents=True, exist_ok=True)
    im.save()
    bpy.data.images.remove(im)


def _snap(meshes):
    """Static copy of the evaluated meshes: [(mesh, matrix)]."""
    dg = bpy.context.evaluated_depsgraph_get()
    return [(bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg), o.matrix_world.copy()) for o in meshes]


def _verts(s):
    a = np.empty(len(s[0].vertices) * 3, np.float32)
    s[0].vertices.foreach_get('co', a)
    M = np.array(s[1])
    return a.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]


def _put(sc, snap, x=0.0, yaw=0.0, y=0.0, z=0.0):
    T = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(yaw), 4, 'Z')
    for me, M in snap:
        o = bpy.data.objects.new('s', me)
        o.matrix_world = T @ M
        sc.collection.objects.link(o)


def _label(sc, text, loc, size, pitch):
    c = bpy.data.curves.new('t', 'FONT')
    c.body, c.size = text, size
    o = bpy.data.objects.new('t', c)
    m = bpy.data.materials.new('t')
    if not m.node_tree:
        m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (0, 0, 0, 1)
    b.inputs['Emission Color'].default_value = (.75, .7, .6, 1)
    b.inputs['Emission Strength'].default_value = 1
    c.materials.append(m)
    o.location, o.rotation_euler = loc, (math.pi / 2 - math.radians(pitch), 0, 0)
    sc.collection.objects.link(o)


def _load(src):
    """GLB path, object or list -> (meshes, armature, clip names)."""
    if isinstance(src, (str, pathlib.Path)):
        from .scene import reset
        reset()
        bpy.ops.import_scene.gltf(filepath=str(src))
        objs = [o for o in bpy.context.scene.objects if not o.name.startswith('Icosphere')]
    else:
        objs = list(src) if isinstance(src, (list, tuple)) else [src]
        objs += [c for o in objs for c in o.children_recursive]
    arm = next((o for o in objs if o.type == 'ARMATURE'), None)
    ms = [o for o in objs if o.type == 'MESH' and len(o.data.polygons)]
    if arm:
        ms = [o for o in ms if o.find_armature() or o.parent == arm]
        if arm.animation_data:
            for tr in arm.animation_data.nla_tracks:
                tr.mute = True
    return ms, arm, [a.name for a in bpy.data.actions] if arm else []


def _pose(arm, name, f):
    a = bpy.data.actions[name]
    ad = arm.animation_data or arm.animation_data_create()
    ad.action, ad.action_slot = a, a.slots[0]
    lo, hi = a.frame_range
    bpy.context.scene.frame_set(int(round(lo + (hi - lo) * f)))
    bpy.context.view_layer.update()


def sheet(src, out_png, clips=None, stance='idle', phases=None, width=1600, yaw=35.0, with_turn=True, with_game=True):
    """Review sheet: 4-yaw turnaround, the true game view (1:1 pixels of a 1080p screen) with a zoom, and 5 phases per clip.

    src: GLB path (resets the file!) or objects of the current scene. clips: names to show (default all).
    phases: list of normalised times; default 5 even ones for loops, 0 .2 .4 .52 .7 1 for one-shots.
    """
    ms, arm, names = _load(src)
    names = [n for n in names if clips is None or n in clips]
    if arm and stance in names:
        _pose(arm, stance, 0)
    snap = _snap(ms)
    pts = np.concatenate([_verts(k) for k in snap])
    lo, hi = pts.min(0), pts.max(0)
    H = float(hi[2])
    R = float(np.abs(pts[:, :2]).max())
    rows = []
    if with_turn:
        h = 680
        sc = _scene('turn', width, h)
        _rig_lights(sc)
        _ground(sc, plain=True)
        view = max(H * 1.16, 8 * R / width * h * 1.02)
        step = view * width / h / 4
        for i, a in enumerate((0, 90, 180, 270)):
            _put(sc, snap, (i - 1.5) * step, a + 12)
        _camera(sc, (0, 0, H * 0.5), 6, 30, ortho=view)
        rows.append(_render(sc))
    if with_game:
        h, wl = 540, int(width * 0.62)
        sc = _scene('game', wl, h)
        _rig_lights(sc)
        _ground(sc)
        gap = max(2.4, R * 2.4)
        for i, a in enumerate((yaw, -yaw, 180 - yaw, 180 + yaw)):
            _put(sc, snap, (i - 1.5) * gap, a, y=(-1) ** i * gap * 0.35)
        k = max(1.0, H / 2.6)                                             # only bosses pull the camera back
        _camera(sc, (0, 0, H * 0.4), dist=CAM_DIST * k, vfov=math.degrees(2 * math.atan(math.tan(math.radians(VFOV / 2)) * h / 1080)))
        a = _render(sc)
        sc2 = _scene('zoom', width - wl, h)
        _rig_lights(sc2)
        _ground(sc2)
        _put(sc2, snap, 0, yaw)
        _camera(sc2, (0, 0, H * 0.46), vfov=math.degrees(2 * math.atan(max(H * 0.95, R * 1.7) / 2 / CAM_DIST)))
        rows.append(np.concatenate([a, _render(sc2)], 1))
    for n in names if arm else []:
        lo_f, hi_f = bpy.data.actions[n].frame_range
        _pose(arm, n, 1.0)
        end = _snap(ms)
        _pose(arm, n, 0.0)
        ss = [_snap(ms)]
        loop = max(float(np.abs(_verts(end[k]) - _verts(ss[0][k])).max()) for k in range(len(ms))) < 0.004 and n in LOOPS
        ph = [i / 5 for i in range(5)] if loop else [0, .2, .4, .52, .7, 1]
        if phases:
            ph = phases
        for f in ph[1:]:
            _pose(arm, n, f)
            ss.append(_snap(ms))
        cell, h = width // len(ph), 330
        p = math.radians(PITCH)
        c, s_ = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
        pt = np.concatenate([_verts(k) for s in ss for k in s])
        x, y = pt[:, 0] * c - pt[:, 1] * s_, pt[:, 0] * s_ + pt[:, 1] * c
        v = pt[:, 2] * math.cos(p) + y * math.sin(p)
        view = max(float(np.ptp(v)) * 1.12, float(np.ptp(x)) * 1.06 * h / cell)
        sc = _scene('clip_' + n, width, h, samples=12)
        _rig_lights(sc)
        _ground(sc)
        step = view * cell / h
        for i, s in enumerate(ss):
            _put(sc, s, (i - (len(ph) - 1) / 2) * step - float(x.max() + x.min()) / 2, yaw)
        mid = float(v.max() + v.min()) / 2
        _camera(sc, (0, 0, mid / math.cos(p)), ortho=view)
        up, fw = Vector((0, math.sin(p), math.cos(p))), Vector((0, -math.cos(p), math.sin(p)))
        _label(sc, f'{n}  {(hi_f - lo_f) / 30:.2f}s', Vector((-view * width / h / 2 + view * .03, 0, mid / math.cos(p))) + up * view * .41 + fw * 5, view * 0.06, PITCH)
        rows.append(_render(sc))
    _save(np.concatenate(rows, 0), out_png)
    log(f'sheet {out_png} {len(names)} clips, height {H:.2f} m, min z {lo[2]:.3f}')
    return out_png


def lineup(src, out_png, width=1600, cols=None, yaw=25.0, figure=True, title=True):
    """Kits and props: every piece on the stone floor at the game pitch, labelled, with a 2 m grey figure for scale."""
    ms, _, _ = _load(src)
    ms = sorted(ms, key=lambda o: o.name)
    items = []
    for o in ms:
        s = _snap([o])
        s = [(s[0][0], Matrix.Identity(4))]
        items.append((o.name, s, _verts(s[0])))
    r = [float(np.linalg.norm(v[:, :2], axis=1).max()) for _, _, v in items]
    cell = max(np.percentile(r, 90) * 2.1, 0.7)
    cols = cols or max(3, int(math.ceil(math.sqrt(len(items) * 1.7))))
    rows = math.ceil(len(items) / cols)
    top = max(float(v[:, 2].max()) for _, _, v in items)
    dy = cell + top * 0.75
    p = math.radians(PITCH)
    hgt = (rows * dy + cell * 0.4) * math.sin(p) + top * math.cos(p)
    W = cols * cell * 1.04 + (0.9 if figure else 0)
    sc = _scene('lineup', width, int(width * hgt / W))
    _rig_lights(sc)
    _ground(sc)
    x0 = -(cols - 1) / 2 * cell + (0.45 if figure else 0)
    for i, (n, s, _) in enumerate(items):
        x, y = x0 + (i % cols) * cell, (rows - 1) / 2 * dy - (i // cols) * dy
        _put(sc, s, x, yaw, y=y)
        if title:
            _label(sc, n, (x - cell * 0.46, y - dy * 0.5, 0.05), cell * 0.075, PITCH)
    if figure:
        me = bpy.data.meshes.new('fig')
        a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
        pr = [(.05, 0), (.2, .02), (.16, .9), (.24, 1.45), (.08, 1.6), (.12, 1.72), (.11, 1.9), (.02, 2.0)]
        me.from_pydata([(math.cos(q) * w, math.sin(q) * w * .7, z) for w, z in pr for q in a], [], [(j * 16 + k, j * 16 + (k + 1) % 16, (j + 1) * 16 + (k + 1) % 16, (j + 1) * 16 + k) for j in range(len(pr) - 1) for k in range(16)])
        gm = bpy.data.materials.new('fig')
        next(n for n in gm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (.12, .12, .12, 1)
        me.materials.append(gm)
        _put(sc, [(me, Matrix.Identity(4))], -W / 2 + 0.45, 0, y=-(rows - 1) / 2 * dy)
    _camera(sc, (0, 0, top * 0.5), ortho=hgt, dist=60)
    _save(_render(sc), out_png)
    log(f'lineup {out_png}, {len(items)} pieces')
    return out_png


def item_icon(obj, out_png, size=256, yaw=30.0, pitch=18.0, roll=0.0, tint='#2c2a26', rim='#ff9a45', fill=0.86):
    """Inventory icon: 3/4 view, strong cool key, warm rim, dark vignette. roll tilts long weapons (45 = diagonal)."""
    objs = obj if isinstance(obj, (list, tuple)) else [obj]
    objs = list(objs) + [c for o in objs for c in o.children_recursive if c.type == 'MESH']
    snap = _snap([o for o in objs if o.type == 'MESH'])
    p = np.concatenate([_verts(k) for k in snap])
    c = Vector((p.min(0) + p.max(0)) / 2)
    sc = _scene('icon', size * 2, size * 2, 32, transparent=True)
    T = Matrix.Rotation(math.radians(roll), 4, 'Y') @ Matrix.Rotation(math.radians(yaw), 4, 'Z') @ Matrix.Translation(-c)
    q = np.array([T @ (Vector(v)) for v in p])
    for me, M in snap:
        o = bpy.data.objects.new('i', me)
        o.matrix_world = T @ M
        sc.collection.objects.link(o)
    pr = math.radians(pitch)
    vert = q[:, 2] * math.cos(pr) + q[:, 1] * math.sin(pr)
    k = 2 * max(np.abs(q[:, 0]).max(), np.abs(vert).max()) / fill
    _camera(sc, (0, 0, 0), pitch, 20, ortho=k)
    _light(sc, 'SUN', '#cfd8dc', 5.0, rot=(48, 0, -42), size=8)
    _light(sc, 'SUN', rim, 6.0, rot=(-70, 0, -40), size=3)
    _light(sc, 'SUN', '#6f8fa0', 2.5, rot=(-60, 0, 130), size=3)
    _world(sc, '#56636a', 0.5)
    a = _render(sc)
    a = (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) / 4
    y, x = np.mgrid[0:size, 0:size] / (size - 1) * 2 - 1
    r = np.sqrt(x * x + (y + 0.1) ** 2)
    col = np.array([int(tint[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    bg = col * np.clip(1.15 - r * 0.95, 0.12, 1)[..., None]
    al = a[..., 3:4]
    sh = np.roll(np.roll(al, size // 40, 0), size // 60, 1) * 0.5       # soft drop shadow
    rgb = a[..., :3] * al + bg * (1 - sh) * (1 - al)
    _save(np.concatenate([rgb, np.ones_like(al)], 2), out_png)
    log(f'icon {out_png}')
    return out_png
