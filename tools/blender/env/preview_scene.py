"""Looks at arch.glb as a place: a 24 x 16 m sample layout per zone, seen by the game camera.

blender -b --factory-startup --python preview_scene.py -- <snow|crypt|boss> [far|close] [width]
Writes artifacts/art/arch/place_<zone>[_far].png. Cycles on the CPU only (the GPU of this desktop is off limits).

Everything is placed in game space (metres, Y up, +Z towards the camera). Light, fog and tone curve follow MOODS in
src/game/render/stage.ts: same key, fill, sky, hero light, candela, ACES curve and vignette, so brightness is close to
the game. Its weather cover (snow on ledges) is imitated in the material.
"""
import math
import pathlib
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
ROOT = pathlib.Path(__file__).resolve().parents[3]
ENV = ROOT / 'public/assets/env'
OUT = ROOT / 'artifacts/art/arch'
PITCH, FOV, DIST, BACK = math.radians(47.7), math.radians(35), 15.9, .42
G2B = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def lin(h):
    c = [(h >> s & 255) / 255 for s in (16, 8, 0)]
    return [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in c]


MOOD = dict(
    snow=dict(key=(0xa9c4dc, .12), fill=(0xd8e4e8, 1.3), sky=(0xb2e4fc, .4), ground=0xaac2cc, hero=(0xffd6b8, 25, 4.6, 1.1), lamps=.68, fog=0x7b888b, void=0x485154, fogD=.032, start=-1.8, vig=.3),
    crypt=dict(key=(0xa8c8c6, .14), fill=(0xccd2cc, .32), sky=(0x98c4cc, .4), ground=0x1a1814, hero=(0xffe8d0, 19, 4.4, .9), lamps=1, fog=0x2c3634, void=0x131a1a, fogD=.043, start=-2.4, vig=.3),
    boss=dict(key=(0xc8e0d8, .24), fill=(0xd8e6dc, .55), sky=(0xe7fff8, .62), ground=0x0a1210, hero=(0xffe8cc, 14, 3.4, .5), lamps=1, fog=0x646555, void=0x2a2e28, fogD=.064, start=-3.5, vig=.28),
    # even light for the contact sheet
    sheet=dict(key=(0xffffff, 2.2), fill=(0xe8eef0, 1.1), sky=(0xd8e8f0, 1.5), ground=0x404448, hero=None, lamps=1, fog=0, void=0x3a3f42, fogD=0, start=0, vig=0),
)


def start(w, h, samples=40):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    c = s.cycles
    c.device = 'CPU'
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = .03
    c.use_denoising = True
    c.denoiser = 'OPENIMAGEDENOISE'
    if hasattr(c, 'denoising_use_gpu'):
        c.denoising_use_gpu = False
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces, c.volume_bounces = 3, 2, 1, 0, 0
    c.caustics_reflective = c.caustics_refractive = False
    c.sample_clamp_indirect = 2
    s.render.threads_mode = 'FIXED'
    s.render.threads = 5
    s.render.resolution_x, s.render.resolution_y = w, h
    s.view_settings.view_transform = 'Raw'
    s.view_layers[0].use_pass_z = True
    return s


def load(path):
    """Kit pieces of a GLB: name -> mesh, size and box in game space, flames."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    kit = {}
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.type != 'MESH':
            continue
        n = len(o.data.vertices)
        v = np.empty(n * 3, np.float32)
        o.data.vertices.foreach_get('co', v)
        v = v.reshape(-1, 3)[:, [0, 2, 1]] * (1, 1, -1)
        lo, hi = v.min(0), v.max(0)
        kit[o.name] = dict(mesh=o.data, lo=lo, hi=hi, size=hi - lo, flames=[tuple(c.location[i] * s for i, s in ((0, 1), (2, 1), (1, -1))) for c in o.children if c.type == 'EMPTY'])
    for m in {m for k in kit.values() for m in k['mesh'].materials}:
        dress(m)
    for o in new:
        bpy.data.objects.remove(o)
    return kit


def dress(m):
    """Vertex colour and the occlusion map darken the colour, as in the game."""
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    src = b.inputs['Base Color'].links[0].from_socket if b.inputs['Base Color'].links else None
    if not src:
        return
    vc = nt.nodes.new('ShaderNodeVertexColor')
    mul = nt.nodes.new('ShaderNodeVectorMath')
    mul.operation = 'MULTIPLY'
    nt.links.new(src, mul.inputs[0])
    nt.links.new(vc.outputs[0], mul.inputs[1])
    out = mul.outputs[0]
    orm = b.inputs['Roughness'].links[0].from_node if b.inputs['Roughness'].links else None
    if orm and orm.type in ('SEPARATE_COLOR', 'SEPRGB'):
        f = nt.nodes.new('ShaderNodeMapRange')
        f.inputs['To Min'].default_value = .45
        nt.links.new(orm.outputs[0], f.inputs[0])
        k = nt.nodes.new('ShaderNodeVectorMath')
        k.operation = 'SCALE'
        nt.links.new(out, k.inputs[0])
        nt.links.new(f.outputs[0], k.inputs['Scale'])
        out = k.outputs[0]
    # snow that lies on what looks up; the amount is a property of the scene
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(geo.outputs['Normal'], sep.inputs[0])
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = .9
    noise.inputs['Detail'].default_value = 5
    nt.links.new(geo.outputs['Position'], noise.inputs['Vector'])
    a = nt.nodes.new('ShaderNodeMath')
    a.operation = 'MULTIPLY_ADD'
    nt.links.new(sep.outputs[2], a.inputs[0])
    a.inputs[1].default_value = 1.0
    nt.links.new(noise.outputs[0], a.inputs[2])
    r = nt.nodes.new('ShaderNodeMapRange')
    r.inputs['From Min'].default_value, r.inputs['From Max'].default_value = 1.36, 1.56
    nt.links.new(a.outputs[0], r.inputs[0])
    amt = nt.nodes.new('ShaderNodeMath')
    amt.operation = 'MULTIPLY'
    amt.name = 'SNOW'
    amt.inputs[1].default_value = 0
    nt.links.new(r.outputs[0], amt.inputs[0])
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    nt.links.new(amt.outputs[0], mix.inputs[0])
    nt.links.new(out, mix.inputs[6])
    mix.inputs[7].default_value = (*lin(0xb9bcb8), 1)
    nt.links.new(mix.outputs[2], b.inputs['Base Color'])


def cover(v):
    for m in bpy.data.materials:
        if m.node_tree and 'SNOW' in m.node_tree.nodes:
            m.node_tree.nodes['SNOW'].inputs[1].default_value = v


LAMPS = []


def put(kit, name, x, z, yaw=0, y=0.0, s=1.0, light=None, pitch=0, roll=0):
    if name not in kit:
        return
    k = kit[name]
    o = bpy.data.objects.new(name, k['mesh'])
    bpy.context.scene.collection.objects.link(o)
    g = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(yaw), 4, 'Y') @ Matrix.Rotation(math.radians(pitch), 4, 'X') @ Matrix.Rotation(math.radians(roll), 4, 'Z') @ Matrix.Scale(s, 4)
    o.matrix_world = G2B @ g @ G2B.inverted()
    if k['flames'] and light:
        p = [g @ Vector(f) for f in k['flames']]
        for q in p:
            flame(q)
        c = sum(p, Vector()) / len(p)
        LAMPS.append((c + Vector((0, .25, .15)), light))
    return o


def flame(p):
    me = bpy.data.meshes.get('flame')
    if not me:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
        o = bpy.context.object
        me = o.data
        me.name = 'flame'
        m = bpy.data.materials.new('flame')
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        e, out = nt.nodes.new('ShaderNodeEmission'), nt.nodes.new('ShaderNodeOutputMaterial')
        e.inputs[0].default_value = (1, .42, .1, 1)
        e.inputs[1].default_value = 5
        nt.links.new(e.outputs[0], out.inputs[0])
        me.materials.append(m)
        bpy.data.objects.remove(o)
    o = bpy.data.objects.new('flame', me)
    bpy.context.scene.collection.objects.link(o)
    o.matrix_world = G2B @ Matrix.Translation(p + Vector((0, .04, 0))) @ Matrix.Diagonal((.018, .045, .018, 1)) @ G2B.inverted()
    o.visible_shadow = o.visible_diffuse = False


def lamp(p, cd, color=0xffa257, r=.06):
    d = bpy.data.lights.new('lamp', 'POINT')
    d.energy = cd * 4 * math.pi
    d.color = lin(color)
    d.shadow_soft_size = r
    o = bpy.data.objects.new('lamp', d)
    o.location = G2B @ Vector(p)
    bpy.context.scene.collection.objects.link(o)


def sun(direction, color, power, angle=2.0, shadow=True):
    d = bpy.data.lights.new('sun', 'SUN')
    d.energy, d.color, d.angle = power, lin(color), math.radians(angle)
    d.use_shadow = shadow
    o = bpy.data.objects.new('sun', d)
    o.rotation_euler = (G2B.to_3x3() @ Vector(direction)).to_track_quat('Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(o)


def light(mood, hero=(0, 0)):
    m = MOOD[mood]
    sun((-11, 22, 5), *m['key'], 3)
    sun((.12, .22, 1), *m['fill'], 25)
    w = bpy.data.worlds.new('w')
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = next(n for n in nt.nodes if n.type == 'BACKGROUND')
    tc, sep, mr, mix = nt.nodes.new('ShaderNodeTexCoord'), nt.nodes.new('ShaderNodeSeparateXYZ'), nt.nodes.new('ShaderNodeMapRange'), nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    nt.links.new(sep.outputs[2], mr.inputs[0])
    mr.inputs['From Min'].default_value = -1
    nt.links.new(mr.outputs[0], mix.inputs[0])
    mix.inputs[6].default_value, mix.inputs[7].default_value = (*lin(m['ground']), 1), (*lin(m['sky'][0]), 1)
    nt.links.new(mix.outputs[2], bg.inputs[0])
    bg.inputs[1].default_value = m['sky'][1] / math.pi
    if m['hero']:
        c, cd, y, back = m['hero']
        lamp((hero[0], y, hero[1] - back), cd, c, .25)
    for p, cd in LAMPS:
        lamp(p, cd * m['lamps'])


def camera(x, z, dist=DIST, ortho=None):
    d = bpy.data.cameras.new('cam')
    d.sensor_fit = 'VERTICAL'
    d.angle_y = FOV
    d.clip_end = 300
    if ortho:
        d.type, d.ortho_scale = 'ORTHO', ortho
    o = bpy.data.objects.new('cam', d)
    o.location = G2B @ Vector((x, math.sin(PITCH) * dist, z + BACK + math.cos(PITCH) * dist))
    o.rotation_euler = (math.pi / 2 - PITCH, 0, 0)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.scene.camera = o


def render(out, mood, dist=DIST):
    """Linear pixels and depth out of Cycles, then fog, ACES and vignette as in stage.ts."""
    import OpenImageIO as oiio
    s = bpy.context.scene
    f = s.render.image_settings
    if hasattr(f, 'media_type'):
        f.media_type = 'MULTI_LAYER_IMAGE'
    f.file_format = 'OPEN_EXR_MULTILAYER'
    f.color_depth = '16'
    tmp = OUT / 'tmp.exr'
    s.render.filepath = str(tmp)
    s.render.use_file_extension = False
    bpy.ops.render.render(write_still=True)
    ch = {}                                                             # Blender writes one part per pass
    for i in range(max(1, oiio.ImageBuf(str(tmp)).nsubimages)):
        img = oiio.ImageBuf(str(tmp), i, 0)
        a = img.get_pixels(oiio.FLOAT)
        for k, n in enumerate(img.spec().channelnames):
            ch[f'{img.spec().getattribute("name") or ""}.{n}'] = a[..., k]
    pick = lambda *ks: next(v for n, v in ch.items() if all(k in n for k in ks[:-1]) and n.endswith(ks[-1]))
    try:
        c = np.stack([pick('Combined', f'.{k}') for k in 'RGB'], -1)
        z = next(v for n, v in ch.items() if 'Depth' in n)
    except StopIteration:
        raise SystemExit(f'passes in the file: {list(ch)}')
    tmp.unlink()
    m = MOOD[mood]
    h, w = z.shape
    yy, xx = np.mgrid[0:h, 0:w]
    v = (yy + .5) / h * 2 - 1
    u = ((xx + .5) / w * 2 - 1) * w / h
    if mood != 'sheet':
        far = z > 250
        depth = np.where(far, 60, z)
        x = np.maximum(depth - (dist + m['start']), 0)
        fog = (1 - np.exp(-m['fogD'] * x))[..., None]
        c = np.where(far[..., None], np.array(lin(m['void'])), c)
        c = c * (1 - fog) + np.array(lin(m['fog'])) * fog
    else:
        c = np.where((z > 250)[..., None], np.array(lin(m['void'])), c)
    # no matrix products here: Apple's BLAS crashes inside Blender
    mul = lambda c, m: np.stack([c[..., 0] * r[0] + c[..., 1] * r[1] + c[..., 2] * r[2] for r in m], -1)
    c = np.nan_to_num(c, posinf=50) / .6                                # three's acesFilmicToneMapping
    c = mul(c, [[.59719, .35458, .04823], [.076, .90834, .01566], [.0284, .13383, .83777]])
    c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081)
    c = np.clip(mul(c, [[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]]), 0, 1)
    c = np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)
    r2 = (u / (w / h)) ** 2 + v ** 2
    c = c * (1 - m['vig'] * np.clip(r2 / 2, 0, 1) ** 1.2)[..., None]
    print('mean luma', round(float(mul(c, [[.2126, .7152, .0722]]).mean()), 3))
    o = oiio.ImageBuf(oiio.ImageSpec(w, h, 3, oiio.UINT8))
    o.set_pixels(o.roi, c.astype(np.float32).copy(order='C'))
    o.write(str(out))
    print('wrote', out, flush=True)


# --- ground ---------------------------------------------------------------------------------------------------------------------
def image(f, data=True):
    i = bpy.data.images.load(str(f), check_existing=True)
    if data:
        i.colorspace_settings.name = 'Non-Color'
    return i


def ground(x0, z0, x1, z1, low='earth_frozen', high='snow_trampled', bias=.1, amp=.12, y=0.0, hole=None):
    """Terrain: two ground sets blended by their heights along noise, like terrain.ts."""
    d = ENV / 'ground'
    nx, nz = int((x1 - x0) * 5), int((z1 - z0) * 5)
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=nx, y_subdivisions=nz, size=1)
    o = bpy.context.object
    me = o.data
    v = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', v)
    v = v.reshape(-1, 3)
    X, Z = x0 + (v[:, 0] + .5) * (x1 - x0), z0 + (.5 - v[:, 1]) * (z1 - z0)
    from arch_rocks import noise3
    h = noise3(np.stack([X, X * 0, Z], 1), 5, .22, 3)
    H = y + amp * h * np.clip(np.minimum.reduce([X - x0, x1 - X, Z - z0, z1 - Z]) / 2, 0, 1)
    if hole:
        H = np.where((X > hole[0]) & (X < hole[2]) & (Z > hole[1]) & (Z < hole[3]), y - .1, H)
    v = np.stack([X, -Z, H], 1).astype(np.float32)
    me.vertices.foreach_set('co', v.ravel())
    o.location = (0, 0, 0)
    for p in me.polygons:
        p.use_smooth = True
    if not (d / f'{high}_color.webp').exists():
        return
    m = bpy.data.materials.new('ground')
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes.new, nt.links.new
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    geo = N('ShaderNodeNewGeometry')
    mp = N('ShaderNodeVectorMath')
    mp.operation = 'SCALE'
    mp.inputs['Scale'].default_value = .25
    L(geo.outputs['Position'], mp.inputs[0])
    sets = []
    for n in (low, high):
        t = {}
        for k in ('color', 'normal', 'orh'):
            i = N('ShaderNodeTexImage')
            i.image = image(d / f'{n}_{k}.webp', k != 'color')
            L(mp.outputs[0], i.inputs[0])
            t[k] = i.outputs[0]
        s = N('ShaderNodeSeparateColor')
        L(t['orh'], s.inputs[0])
        t.update(ao=s.outputs[0], rough=s.outputs[1], h=s.outputs[2])
        sets.append(t)

    def math_(op, *a):
        n = N('ShaderNodeMath')
        n.operation = op
        for i, q in enumerate(a):
            if isinstance(q, (int, float)):
                n.inputs[i].default_value = q
            else:
                L(q, n.inputs[i])
        return n.outputs[0]
    ns = N('ShaderNodeTexNoise')
    ns.inputs['Scale'].default_value = .23
    ns.inputs['Detail'].default_value = 4
    L(geo.outputs['Position'], ns.inputs['Vector'])
    k = math_('ADD', math_('MULTIPLY', math_('SUBTRACT', ns.outputs[0], .5), 3.0), bias)
    k = math_('ADD', k, math_('MULTIPLY', math_('SUBTRACT', sets[1]['h'], sets[0]['h']), .5))
    mr = N('ShaderNodeMapRange')
    mr.interpolation_type = 'SMOOTHSTEP'
    mr.inputs['From Min'].default_value, mr.inputs['From Max'].default_value = -.12, .12
    L(k, mr.inputs[0])

    def mix(a, c, kind='RGBA'):
        n = N('ShaderNodeMix')
        n.data_type = kind
        i, j = (6, 7) if kind == 'RGBA' else (2, 3)
        L(mr.outputs[0], n.inputs[0]); L(a, n.inputs[i]); L(c, n.inputs[j])
        return n.outputs[2 if kind == 'RGBA' else 0]
    ao = N('ShaderNodeVectorMath')
    ao.operation = 'SCALE'
    L(mix(sets[0]['color'], sets[1]['color']), ao.inputs[0])
    L(math_('ADD', math_('MULTIPLY', mix(sets[0]['ao'], sets[1]['ao'], 'FLOAT'), .5), .5), ao.inputs['Scale'])
    L(ao.outputs[0], b.inputs['Base Color'])
    L(mix(sets[0]['rough'], sets[1]['rough'], 'FLOAT'), b.inputs['Roughness'])
    # a world-aligned normal map: tangent space of a floor is the world itself
    nm = N('ShaderNodeVectorMath')
    nm.operation = 'MULTIPLY_ADD'
    L(mix(sets[0]['normal'], sets[1]['normal']), nm.inputs[0])
    nm.inputs[1].default_value, nm.inputs[2].default_value = (2, 2, 2), (-1, -1, -2)
    ad = N('ShaderNodeVectorMath')
    ad.operation = 'ADD'
    L(nm.outputs[0], ad.inputs[0]); L(geo.outputs['Normal'], ad.inputs[1])
    nn = N('ShaderNodeVectorMath')
    nn.operation = 'NORMALIZE'
    L(ad.outputs[0], nn.inputs[0]); L(nn.outputs[0], b.inputs['Normal'])
    me.materials.append(m)


def figure(x, z):
    """Stand-in of 2.05 m for the scale."""
    p = ROOT / 'public/assets/characters/penitent/penitent.glb'
    before = set(bpy.data.objects)
    if p.exists():
        try:
            bpy.ops.import_scene.gltf(filepath=str(p))
            new = [o for o in bpy.data.objects if o not in before]
            for o in new:
                if o.type != 'MESH' and o.type != 'ARMATURE':
                    continue
                if o.animation_data:
                    o.animation_data_clear()
            top = [o for o in new if not o.parent]
            for o in top:
                o.location = o.location + G2B @ Vector((x, 0, z))
            return
        except Exception as e:
            print('no figure:', e)
    bpy.ops.mesh.primitive_cylinder_add(radius=.28, depth=2.05, location=G2B @ Vector((x, 1.02, z)))


def sheet_view(out):
    s = bpy.context.scene
    bpy.context.view_layer.update()
    pts = [G2B.inverted() @ (o.matrix_world @ Vector(c)) for o in s.objects if o.type == 'MESH' for c in o.bound_box]
    P = np.array([tuple(p) for p in pts])
    u, v = P[:, 0], P[:, 1] * math.cos(PITCH) - P[:, 2] * math.sin(PITCH)
    lo, hi = np.array([u.min(), v.min()]), np.array([u.max(), v.max()])
    c = (lo + hi) / 2
    size = max(hi[1] - lo[1], (hi[0] - lo[0]) * s.render.resolution_y / s.render.resolution_x) * 1.04
    camera(0, 0, 120, size)
    o = s.camera
    o.location += Vector((c[0], 0, 0)) + (o.rotation_euler.to_matrix() @ Vector((0, 1, 0))) * (c[1] + BACK * math.sin(PITCH))
    bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, -.17))
    m = bpy.data.materials.new('floor')
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (.12, .125, .13, 1)
    b.inputs['Roughness'].default_value = .9
    bpy.context.object.data.materials.append(m)
    light('sheet')
    render(out, 'sheet')


# --- the three places ----------------------------------------------------------------------------------------------------------------
def tiles(K, r, names, x0, z0, x1, z1, y=0.0, skip=0.0, weights=None):
    for x in range(x0, x1, 2):
        for z in range(z0, z1, 2):
            if r.random() >= skip:
                put(K, str(r.choice(names, p=weights)), x + 1, z + 1, 90 * int(r.integers(4)), y)


def snow(K):
    r = np.random.default_rng(4)
    ground(-26, -20, 26, 7.2, bias=.22, amp=.1)
    tiles(K, r, ['floor_slab_a', 'floor_slab_b', 'floor_slab_c', 'floor_slab_d', 'floor_cobble_a', 'floor_cobble_b'], -4, -6, 4, 4, .02, .3)
    tiles(K, r, ['floor_cobble_a', 'floor_cobble_b'], -2, -12, 2, -6, .02, .1)
    for n, x, z, a in (('wall_4', -10, -6, 0), ('wall_window_4', -6, -6, 0), ('gate_frame', -2 + 2, -6, 0), ('wall_4', 4, -6, 0), ('wall_ruin_4', 8, -6, 0), ('wall_ruin_b_4', 12, -6, 0), ('wall_corner', -12.1, -6, 0),
                       ('wall_4', -12.1, -3.6, 90), ('wall_ruin_4', -12.1, .4, 90), ('wall_low_4', -12.1, 4.4, 90)):
        put(K, n, x if n != 'gate_frame' else 0, z, a)
    put(K, 'wall_2', -3, -6)
    put(K, 'wall_end', 2.1, -6, 90)
    put(K, 'buttress', -8, -4.6)
    put(K, 'buttress', 5.9, -4.6)
    put(K, 'gate_grille', 0, -6, 0, 2.2)
    put(K, 'pillar_broken_a', 8.2, .6, 20)
    put(K, 'pillar_drum', 5.6, 3.2, 40)
    put(K, 'pillar_drum', 9.9, 3.2, 100, .5, pitch=90)
    put(K, 'finial', 6.6, -3.6, 30, .22, roll=88)
    put(K, 'cornice_broken', 9.6, -3.4, -20)
    for x, n in ((-10, 'wall_low_4'), (-6, 'railing_stone'), (-4, 'railing_stone'), (-1.4, 'wall_low_2'), (3.2, 'railing_timber'), (5.2, 'railing_timber'), (8, 'wall_low_2')):
        put(K, n, x, 6.2, 180)
    for x, n in ((-15, 'cliff_a'), (-9.6, 'cliff_b'), (-4.6, 'cliff_a'), (1.2, 'cliff_a'), (6, 'cliff_b'), (10.9, 'cliff_a')):
        put(K, n, x, 6.2, 0, -7.1)
    for n, x, z, a in (('snow_drift_a', -9.8, -4.9, 0), ('snow_drift_c', 4.6, -4.8, 0), ('snow_drift_b', -11, 1.6, 90), ('snow_drift_c', -8.6, 5.2, 180), ('snow_drift_a', 9.4, 1.9, 40), ('snow_drift_b', 6.8, 4.8, 160)):
        put(K, n, x, z, a)
    for n, x, z, a in (('rock_a', 11.6, 4.4, 30), ('rock_b', 9.9, 5.2, 80), ('rock_b', -5.2, 4.8, 10), ('rock_a', 13.5, -2, 200)):
        put(K, n, x, z, a)
    for n, x, z, a, l in (('brazier', -3.1, -4.6, 0, 20), ('brazier', 3.2, -4.6, 30, 20), ('tree_dead_a', -9.2, .6, 40, 0), ('headstone_a', -7.6, 2.2, 10, 0), ('headstone_b', -6.3, 2.6, -14, 0), ('grave_mound', -7.5, 3.4, 8, 0),
                          ('lantern_floor', -4.9, 3.4, 0, 9), ('rubble_l', 7.6, -4.4, 60, 0), ('rubble_m', 6.2, 1.2, 0, 0), ('fence_iron', -8.9, 4.4, 0, 0), ('cross_ring', -5.1, 2.0, 0, 0)):
        put(K, n, x, z, a, light=l)
    cover(.75)
    figure(1.2, .4)


def crypt(K):
    r = np.random.default_rng(7)
    ks = ['floor_tile_a', 'floor_tile_b', 'floor_tile_c', 'floor_tile_d', 'floor_slab_a', 'floor_slab_b', 'floor_slab_c', 'floor_slab_d']
    tiles(K, r, ks[:4], -4, -10, 4, 10)
    tiles(K, r, ks[4:], -14, -10, -4, 10)
    tiles(K, r, ks[4:], 4, -10, 14, 10)
    for z in range(-9, 10, 2):
        for s in (-1, 1):
            put(K, 'floor_border', s * 4, z, 90 * s, .012)
    put(K, 'floor_medallion', 0, 0, 0, .025)
    put(K, 'floor_tomb', -2.6, 3.6, 0, .025)
    put(K, 'floor_tomb', 2.4, -3.9, 180, .025)
    put(K, 'floor_grate', 7.4, 2.2, 0, .02)
    for x, n in ((-10, 'wall_niche_4'), (-6, 'wall_window_4'), (6, 'wall_window_4'), (10, 'wall_niche_4')):
        put(K, n, x, -10, light=12)
    put(K, 'arch_4', 0, -10)
    put(K, 'wall_2', -3, -10); put(K, 'wall_2', 3, -10)
    for x in (-4, 4, -8, 8, -12, 12):
        put(K, 'wall_end' if abs(x) < 12 else 'wall_corner', x, -9.95, 90)
    for z in (-7.5, -3.5, .5, 4.5):
        put(K, 'wall_4' if z != -3.5 else 'wall_niche_4', -12, z, 90, light=12)
        put(K, 'wall_4' if z != .5 else 'wall_niche_4', 12, z, -90, light=12)
    for z in (-6, 0, 6):
        put(K, 'pillar', -5.4, z)
        put(K, 'pillar' if z else 'pillar_broken_a', 5.4, z)
    put(K, 'pillar_drum', 7.4, .9, 10, .62, pitch=90)
    put(K, 'pillar_slim', -8.6, -8.6); put(K, 'pillar_slim', 8.6, -8.6)
    put(K, 'stair_2', 9.5, -7.6, 0); put(K, 'stair_side', 8.3, -7.6); put(K, 'stair_side', 10.7, -7.6)
    for n, x, z, a, l in (('candelabra', -3.2, -2.6, 0, 9), ('candelabra', 3.3, 2.6, 40, 9), ('candles_a', -4.2, 1.6, 0, 5), ('candles_b', 4.0, -1.5, 0, 5), ('sarcophagus', -8.6, -4.2, 90, 0), ('sarcophagus_open', 8.8, 5.0, 80, 0),
                          ('pew', -8.4, 1.8, 90, 0), ('pew_broken', -8.8, 4.0, 60, 0), ('rubble_m', 6.4, 1.6, 0, 0), ('rubble_s', 4.2, 1.7, 0, 0), ('bones_pile', 8.8, -3.0, 0, 0), ('statue_ringer', 0, -7.6, 0, 0), ('brazier', -1.9, -7.2, 0, 16), ('brazier', 1.9, -7.2, 0, 16), ('urn', -10.8, -8.4, 0, 0), ('urn', -10.2, -8.8, 40, 0)):
        put(K, n, x, z, a, light=l)
    figure(.9, .6)


def boss(K):
    for i in range(12):
        put(K, 'arena_wedge_a' if i % 2 else 'arena_wedge_b', 0, 0, i * 30, .0)
        a = math.radians(i * 30)
        put(K, 'arena_rim', math.sin(a) * 13.7, math.cos(a) * 13.7, i * 30)
    put(K, 'arena_center', 0, 0, 0, .02)
    for a, n in ((-150, 'pillar'), (150, 'pillar'), (-115, 'pillar_broken_a'), (118, 'pillar_broken_a'), (-75, 'pillar_broken_b'), (82, 'pillar')):
        q = math.radians(a)
        put(K, n, math.sin(q) * 10.8, math.cos(q) * 10.8, a)
    put(K, 'facade', 0, -16.6)
    for s in (-1, 1):
        put(K, 'arch_broken_4', s * 9, -15.5, -s * 28)
        put(K, 'wall_ruin_4', s * 13.2, -12.4, -s * 48)
    for n, x, z, a, l in (('brazier', -5.4, -9.4, 0, 24), ('brazier', 5.4, -9.4, 0, 24), ('candles_b', -6.8, -2.6, 0, 8), ('candelabra', 7.6, -4.6, 0, 9), ('bell_fallen', 5.8, 1.6, 30, 0), ('rubble_l', -8.0, 2.4, 30, 0), ('rubble_m', 8.4, 3.2, 0, 0), ('bones_pile', -4.4, 4.6, 0, 0)):
        put(K, n, x, z, a, light=l)
    figure(-1.6, 2.2)


def main(zone, view='', width=1280):
    start(width, width * 9 // 16, 36 if view != 'draft' else 12)
    K = load(ENV / 'arch.glb')
    if (ENV / 'props.glb').exists():
        K.update({k: v for k, v in load(ENV / 'props.glb').items() if k not in K})
    dict(snow=snow, crypt=crypt, boss=boss)[zone](K)
    light(zone, (0, 0))
    d = DIST * dict(far=1.75, close=.6).get(view, 1.5 if zone == 'boss' else 1)
    camera(0, -1.5 if view == 'far' else 0, d)
    render(OUT / f'place_{zone}{"_" + view if view else ""}.png', zone, d)


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]
    w = [int(x) for x in a if x.isdigit()]
    v = [x for x in a[1:] if not x.isdigit()]
    main(a[0], v[0] if v else '', w[0] if w else 1280)
