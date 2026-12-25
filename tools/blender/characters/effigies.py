"""Pictures of the two heroes for the class choice and the character sheet, taken from the models of the game:
public/assets/ui/heroes/<id>.webp, 600 x 1170 px, cut out.

node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 \
  --python tools/blender/characters/effigies.py -- [penitent] [rimebinder]
Run it again after every export of a hero or of the weapon he starts with.
"""
import math
import pathlib
import sys

import bpy
from mathutils import Matrix, Vector

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
from mg.preview import _light, _pose, _scene, _world  # noqa: E402
from mg.util import args  # noqa: E402

ASSETS = ROOT / 'public/assets/characters'
OUT = ROOT / 'public/assets/ui/heroes'
W, H = 600, 1170
# weapon, clip, part of the clip (0..1), turn of the body, colour of the rim light
HEROES = {
    'penitent': ('greatsword', 'idle', 0.0, 20, '#ff9a4a'),
    'rimebinder': ('staff_rime', 'idle', 0.0, 20, '#8fd4ff'),
}


def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    return [o for o in bpy.data.objects if o not in before]


def drawn(objects):
    return [o for o in objects if o.type == 'MESH' and not o.name.startswith('Icosphere')]


def effigy(who):
    weapon, clip, part, turn, rim = HEROES[who]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body = load(ASSETS / who / f'{who}.glb')
    arm = next(o for o in body if o.type == 'ARMATURE')
    held = load(ASSETS / f'weapon-{weapon}' / f'weapon-{weapon}.glb')
    sc = _scene('effigy', W, H, samples=64, transparent=True)
    for o in (*body, *held):
        if o.type != 'MESH' or o in drawn((o,)):
            sc.collection.objects.link(o)
    bpy.context.window.scene = sc
    _pose(arm, clip, part)
    bpy.context.view_layer.update()
    hand = next(o for o in body if o.name.startswith('Socket_RightHand'))
    grip = hand.matrix_world.copy()
    for o in held:
        if o.parent is None:
            o.matrix_world = grip @ o.matrix_world
    root = bpy.data.objects.new('turn', None)
    sc.collection.objects.link(root)
    for o in (*body, *held):
        if o.parent is None:
            world = o.matrix_world.copy()
            o.parent = root
            o.matrix_world = world
    root.rotation_euler.z = math.radians(turn)
    bpy.context.view_layer.update()

    pitch = math.radians(7)
    away = Vector((0, -math.cos(pitch), math.sin(pitch)))
    up = Vector((0, math.sin(pitch), math.cos(pitch)))
    graph = bpy.context.evaluated_depsgraph_get()
    xs, ys = [], []
    for o in drawn((*body, *held)):
        e = o.evaluated_get(graph)
        for v in e.to_mesh().vertices:
            p = e.matrix_world @ v.co
            xs.append(p.x)
            ys.append(p.dot(up))
        e.to_mesh_clear()
    half = max((max(ys) - min(ys)) / 2, (max(xs) - min(xs)) / 2 * H / W) * 1.03
    middle = Vector(((max(xs) + min(xs)) / 2, 0, 0)) + up * ((max(ys) + min(ys)) / 2)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type, cam.data.ortho_scale = 'ORTHO', half * 2
    cam.matrix_world = Matrix.LocRotScale(middle + away * 12, (-away).to_track_quat('-Z', 'Y'), None)
    sc.collection.objects.link(cam)
    sc.camera = cam

    _light(sc, 'SUN', '#cfd4cc', 2.9, rot=(52, 0, -38), size=5)
    _light(sc, 'SUN', rim, 6.5, rot=(-64, 0, 38), size=4)
    _light(sc, 'SUN', '#7f9aa6', 2.4, rot=(-60, 0, -52), size=6)
    _world(sc, '#46555b', 0.42)
    sc.render.image_settings.file_format = 'WEBP'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.image_settings.quality = 88
    OUT.mkdir(parents=True, exist_ok=True)
    sc.render.filepath = str(OUT / f'{who}.webp')
    bpy.ops.render.render(write_still=True)
    print('effigy', who, f'{2 * half:.2f} m high', (OUT / f'{who}.webp').stat().st_size, 'bytes')


for name in args() or HEROES:
    effigy(name)
