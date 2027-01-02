"""Pictures of the two heroes, taken from the models of the game, 600 x 1170 px, cut out:
public/assets/ui/heroes/<class>.webp                         as he starts, for the class choice
public/assets/ui/heroes/gear/<class>-<chest>.webp            for the character panel: the hero in a chest, without a helm
public/assets/ui/heroes/gear/<class>-<chest>-<helm>.webp     what a helm changes in that picture; the two stacked are the dressed hero
A chest that borrows the shape of another one (GEAR_SHAPES in src/contracts/gear.ts) has pictures of its own, in the dye it has in the game.

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1"
$BL --python tools/blender/characters/effigies.py -- [penitent] [rimebinder]
$BL --python tools/blender/characters/effigies.py -- gear <class> [<chest> ...] # one chest with all helms: 5 s; without a name all chests, 13 s
Run both again after every export of a hero, of his gear or of the weapon he starts with.
"""
import json
import math
import pathlib
import re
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
# The frame takes in the weapon. At a turn of 20 the sword points to the side: the frame is 2.81 m high and the Penitent a quarter smaller than at 39, where
# it is 2.12 m. Below 37 the picture cuts a corner off the skirt of his robe.
HEROES = {
    'penitent': ('greatsword', 'idle', 0.0, 39, '#ff9a4a'),
    'rimebinder': ('staff_rime', 'idle', 0.0, 20, '#8fd4ff'),
}
# Helm and chest that are part of the body itself, DEFAULT_SHAPE in src/contracts/gear.ts.
OWN = {'penitent': ('greathelm', 'plate_penitent'), 'rimebinder': ('hood_votive', 'robe_mourner')}
# 84 and not the 88 of the big pictures: a player downloads all of these layers (docs/gear-on-body.md, 3.3).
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


def dyes(who):
    """{base: (shape it borrows, tint of cloth, tint of metal, how far)} of the chests without a shape of their own, read from the tables of the game."""
    code = (ROOT / 'src/contracts/gear.ts').read_text()
    shapes = dict(re.findall(r"(\w+): '(\w+)'", re.search(rf'GEAR_SHAPES.*?\n  {who}: {{(.*?)\n  }}', code, re.S)[1]))
    code = (ROOT / 'src/game/render/gear.ts').read_text()
    looks = {b: (int(c, 16), int(m, 16), float(a)) for b, c, m, a in re.findall(r'(\w+): look\(0x(\w+), 0x(\w+), ([\d.]+)', code)}
    takes = [float(x) for x in re.search(r'TAKES_DYE[^=]*= \[(.*?)\]', code)[1].split(',')][list(HEROES).index(who)]
    out = {}
    for base, shape in shapes.items():
        if base == shape:
            continue
        c, m, a = looks[base]
        out[base] = (shape, tint(c), tint(m), a * (takes if shape in OWN[who] else 1))      # a piece takes the dye whole, his own body as far as his class does
    return out


def tint(rgb):
    """applyGear of render/gear.ts: linear, and as bright as any other one."""
    c = np.array([(rgb >> k & 255) / 255 for k in (16, 8, 0)])
    c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    return c / max(.05, c @ (.3, .5, .2))


def dye(ob, cloth, metal, amount):
    """What Figure.skin of render/hero-view.ts does to the colours of a mesh. Where he is worn the game keeps up to .35 of the old colour, in spots: here the mean."""
    ob.data.materials[0] = ma = ob.data.materials[0].copy()
    nodes, link = ma.node_tree.nodes, ma.node_tree.links.new
    skin = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    base, shine = skin.inputs['Base Color'].links[0].from_socket, skin.inputs['Metallic'].links[0].from_socket

    def node(kind, **values):
        n = nodes.new(kind)
        for k, v in values.items():
            setattr(n, k, v)
        return n
    luma = node('ShaderNodeVectorMath', operation='DOT_PRODUCT')
    luma.inputs[1].default_value = (.3, .5, .2)
    link(base, luma.inputs[0])
    hue = node('ShaderNodeMix', data_type='VECTOR', clamp_factor=True)
    hue.inputs[4].default_value, hue.inputs[5].default_value = cloth, metal
    link(shine, hue.inputs[0])
    lit = node('ShaderNodeVectorMath', operation='SCALE')
    link(hue.outputs[1], lit.inputs[0])
    link(luma.outputs['Value'], lit.inputs['Scale'])
    out = node('ShaderNodeMix', data_type='VECTOR')
    out.inputs[0].default_value = amount * (1 - .35 / 2)
    link(base, out.inputs[4])
    link(lit.outputs[0], out.inputs[5])
    link(out.outputs[1], skin.inputs['Base Color'])


def dress(who, chest, table, colours=None):
    """The hero of stage() in a chest: (scene, meshes he shows under any helm, {helm: its own meshes})."""
    sc, arm, body = stage(who)
    pieces, (own_helm, _) = table['pieces'], OWN[who]
    cut = lambda base, none: table['cuts'][pieces[base]['cut']] if base in pieces else none
    helms = [own_helm, *(b for b, p in pieces.items() if p['slot'] == 'helm')]
    neck = max(cut(h, 0) for h in helms)                                 # what one helm leaves of the head another one hides: all of it belongs to the helms
    under = [o for o in drawn(sc.objects) if o != body] + [share(body, neck, cut(chest, table['triangles']))]
    if chest in pieces:
        under.append(worn(who, chest, arm, pieces[chest], chest))
    if colours:                                                          # of the piece, or of his body where that is the shape
        dye(under[-1], *colours)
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
    borrowed = dyes(who)
    have = [OWN[who][1], *(b for b, p in table['pieces'].items() if p['slot'] == 'chest'), *borrowed]
    if set(chests) - set(have):
        raise SystemExit(f'{who} has the chests {", ".join(have)}')
    out = OUT / 'gear'
    out.mkdir(parents=True, exist_ok=True)
    for chest in chests or have:
        shape, *colours = borrowed.get(chest, (chest,))
        sc, under, over = dress(who, shape, table, colours)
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
