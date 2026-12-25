"""Pictures of the two heroes, taken from the models of the game, 600 x 1170 px, cut out:
public/assets/ui/heroes/<class>.webp                         as he starts, for the class choice
public/assets/ui/heroes/gear/<class>-<chest>.webp            for the character panel: the hero in a chest, without a helm
public/assets/ui/heroes/gear/<class>-<chest>-<helm>.webp     what a helm changes in that picture; the two stacked are the dressed hero

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1"
$BL --python tools/blender/characters/effigies.py -- [penitent] [rimebinder]
$BL --python tools/blender/characters/effigies.py -- gear <class> [<chest> ...] # one chest with all helms: 5 s; without a name all chests, 13 s
Run both again after every export of a hero, of his gear or of the weapon he starts with.
"""
import json
import math
import pathlib
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(HERE.parent), str(HERE)]
import gear_lib  # noqa: E402
from mg.preview import _light, _pose, _render, _scene, _world  # noqa: E402
from mg.util import args  # noqa: E402

ASSETS = ROOT / 'public/assets/characters'
OUT = ROOT / 'public/assets/ui/heroes'
W, H = 600, 1170
# weapon, clip, part of the clip (0..1), turn of the body, colour of the rim light
HEROES = {
    'penitent': ('greatsword', 'idle', 0.0, 20, '#ff9a4a'),
    'rimebinder': ('staff_rime', 'idle', 0.0, 20, '#8fd4ff'),
}
# Helm and chest that are part of the body itself, DEFAULT_SHAPE in src/contracts/gear.ts.
OWN = {'penitent': ('greathelm', 'plate_penitent'), 'rimebinder': ('hood_votive', 'robe_mourner')}
# 84 and not the 88 of the big pictures: all 30 layers together stay below 800 kB (docs/gear-on-body.md, 3.3).
LAYER_QUALITY = 84
# A change of less than this, out of 1, is no shadow that anybody sees: the least that keeps patches of the body out of the layer of a helm.
UNSEEN = 3 / 255


def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    return [o for o in bpy.data.objects if o not in before]


def drawn(objects):
    return [o for o in objects if o.type == 'MESH' and not o.name.startswith('Icosphere')]


def stage(who):
    """The hero as he starts, in the pose, light and frame of all his pictures: (scene, armature, mesh of the body)."""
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
    print('stage', who, f'{2 * half:.2f} m high')
    return sc, arm, drawn(body)[0]


def effigy(who):
    sc, *_ = stage(who)
    sc.render.image_settings.file_format = 'WEBP'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.image_settings.quality = 88
    OUT.mkdir(parents=True, exist_ok=True)
    sc.render.filepath = str(OUT / f'{who}.webp')
    bpy.ops.render.render(write_still=True)
    print('effigy', who, (OUT / f'{who}.webp').stat().st_size, 'bytes')


# --- layers of the doll ----------------------------------------------------------------------------------------------
def share(body, first, last):
    """A copy of the body with the triangles first..last, as a draw range of the game shows them."""
    o = body.copy()
    o.data = body.data.copy()
    bpy.context.scene.collection.objects.link(o)
    gear_lib._only(o, first, last)
    return o


def worn(who, base, arm, piece, chest):
    before = set(bpy.data.objects)
    ob = gear_lib._worn(who, base, arm, piece, chest, draft=False)
    for o in set(bpy.data.objects) - before - {ob}:                      # it hangs on the skeleton of the hero now, not on the one in its file
        bpy.data.objects.remove(o)
    return ob


def dress(who, chest, table):
    """The hero of stage() in a chest: (scene, meshes he shows under any helm, {helm: its own meshes})."""
    sc, arm, body = stage(who)
    pieces, (own_helm, _) = table['pieces'], OWN[who]
    cut = lambda base, none: table['cuts'][pieces[base]['cut']] if base in pieces else none
    helms = [own_helm, *(b for b, p in pieces.items() if p['slot'] == 'helm')]
    neck = max(cut(h, 0) for h in helms)                                 # what one helm leaves of the head another one hides: all of it belongs to the helms
    under = [o for o in drawn(sc.objects) if o != body] + [share(body, neck, cut(chest, table['triangles']))]
    if chest in pieces:
        under.append(worn(who, chest, arm, pieces[chest], chest))
    over = {h: [share(body, cut(h, 0), neck)] if cut(h, 0) < neck else [] for h in helms}
    for h in helms:
        if h in pieces and pieces[h]['triangles']:
            over[h].append(worn(who, h, arm, pieces[h], chest))
    bpy.data.objects.remove(body)
    return sc, under, over


def shot(sc, shown):
    """Rows from the top, colours as on the screen and multiplied with alpha: that is how a browser stacks pictures."""
    for o in drawn(sc.objects):
        o.hide_render = o not in shown
    a = _render(sc).astype(np.float64)
    a[..., :3] *= a[..., 3:]
    return a


def soften(a, times):
    for ax in (0, 1) * times:
        a = (np.roll(a, 1, ax) + 2 * a + np.roll(a, -1, ax)) / 4
    return a


def widen(a, times):
    for ax in (0, 1) * times:
        a = np.roll(a, 1, ax) | a | np.roll(a, -1, ax)
    return a


def layer(dressed, bare):
    """What makes `dressed` out of `bare` when it lies on it: the helm, and the shoulders where it throws a shadow on them.

    Not a picture of the helm alone with the body as holdout: that has no shadow, so the rim light falls on the pauldron behind the helm, and along
    a collar in front of it both layers are half transparent, which is a dark line. The pixels of the dressed hero wherever he differs also take
    less space than the helm with a transparent shadow."""
    changed = widen(soften(np.abs(dressed - bare).max(-1), 5) > UNSEEN, 2)
    c, below, a, a_below = dressed[..., :3], bare[..., :3], dressed[..., 3], bare[..., 3]
    # On the outline as much of the background must come through both layers as through the one picture. A little more is covered only where the layer
    # could not make the pixel dark or bright enough otherwise.
    outline = np.maximum((a - a_below) / np.maximum(1 - a_below, 1e-3),
                         np.maximum((below - c - UNSEEN) / np.maximum(below, 1e-3), (c - below - UNSEEN) / np.maximum(1 - below, 1e-3)).max(-1))
    alpha = (np.where(a > 1 - 1 / 255, 1, outline.clip(0, 1)) * changed)[..., None]
    return np.concatenate([(c - (1 - alpha) * below).clip(0, alpha), alpha], -1)


def save(a, path):
    a = a.copy()
    a[..., :3] /= np.maximum(a[..., 3:], 1e-6)
    im = bpy.data.images.new('layer', W, H, alpha=True)
    im.pixels.foreach_set(np.ascontiguousarray(a[::-1], np.float32).ravel())
    im.filepath_raw, im.file_format = str(path), 'WEBP'
    im.save(quality=LAYER_QUALITY)
    bpy.data.images.remove(im)
    print('layer', path.stem, path.stat().st_size, 'bytes')


def gear(who, *chests):
    table = json.loads((gear_lib.OUT / who / 'gear.json').read_text())
    have = [OWN[who][1], *(b for b, p in table['pieces'].items() if p['slot'] == 'chest')]
    if set(chests) - set(have):
        raise SystemExit(f'{who} has the chests {", ".join(have)}')
    out = OUT / 'gear'
    out.mkdir(parents=True, exist_ok=True)
    for chest in chests or have:
        sc, under, over = dress(who, chest, table)
        sc.render.dither_intensity = 0                                   # two pictures of the same thing must be equal, and noise costs bytes
        bare = shot(sc, under)
        save(bare, out / f'{who}-{chest}.webp')
        for helm, its in over.items():
            save(layer(shot(sc, under + its), bare), out / f'{who}-{chest}-{helm}.webp')


if __name__ == '__main__':
    todo = args()
    if todo[:1] == ['gear']:
        gear(*todo[1:])
    else:
        for name in todo or HEROES:
            effigy(name)
