"""Shared base of the props kit: contract sizes, substances, building blocks, low meshes, per-piece bakes, atlas, export, previews.

Every piece owns a square tile of its atlas and is modelled and baked alone, so one piece can be rebuilt without touching the others.
Space: Blender Z up, metres, the front of a piece faces -Y, the pivot is the origin.
"""
import json
import math
import pathlib
import re
import sys
import traceback

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import bake as B, export as X, materials as M, noise, preview as V, scene as S, sculpt as K  # noqa: E402
from mg.util import apply_mods, bounds, co, dup, edges, get_attr, join, log, normals, remove, set_co, set_mat, tri_count, unit  # noqa: E402

ROOT = mg.ROOT
WORK = ROOT / 'artifacts/art/props'
BAKE = WORK / 'bake'
OUT = ROOT / 'public/assets/env/props.glb'
FILES = dict(props=('stone', 'craft', 'organic'), vault=('vault',))      # the GLB files and the atlases in each
ATLASES = sum(FILES.values(), ())
GLOW = dict(craft=1024, organic=1024, vault=768)                          # size of the emissive maps; the stone atlas has none: its only glow is under the flames of the altar
UNIT = 64                                                                # tile sizes are multiples of this many pixels
SIZE = dict(stone=2048, craft=2048, organic=2048, vault=1536)

_kit = (ROOT / 'src/contracts/kit.ts').read_text()
_rows = re.findall(r"(\w+): P\('(\w+)', ([\d.]+), ([\d.]+), ([\d.]+)", _kit)
KIT = {n: tuple(map(float, size)) for n, f, *size in _rows if f in FILES}
FILE_OF = {n: f for n, f, *_ in _rows if f in FILES}
# Variants that are modelled, baked and packed, but have no id in kit.ts yet. The day the id is added there, `assemble` puts the piece into the GLB.
SPARE = {n: v for n, v in dict(bones_pile_b=(1.2, 1.0, .3), urn_b=(.45, .45, .5)).items() if n not in KIT}
IN_FILE = tuple(KIT)
KIT.update(SPARE)

PIECES = {}
# docs/blender-export-spec.md: triangle budget of every piece; and how deep a piece may reach into the uneven ground (does not count as height)
_spec = (ROOT / 'docs/blender-export-spec.md').read_text()
BUDGET = {n: int(b.replace(',', '')) for n, b in re.findall(r"^\| `(\w+)` \|.*\| ([\d,]+) \|$", _spec, re.M) if n in KIT}
for _n in SPARE:
    BUDGET.setdefault(_n, BUDGET[_n[:-2]])
# These use the allowance of the spec (5 cm or 12 %, whichever is more): cloth needs folds, and roots must not be a heap.
LOOSE = ('rug_runner', 'rug_runner_b', 'rug_end', 'rug_round', 'roots')
SINK = dict(tree_dead_a=.35, tree_dead_b=.30, stump=.14, roots=.14, grave_mound=.18, rubble_l=.16, rubble_m=.12, rubble_s=.10, headstone_a=.12, headstone_b=.12, cross_ring=.12, fence_post=.12, banner_field=.12)


def piece(name, atlas, tile, **opt):
    """Register a builder. tile = edge of its atlas square in units of 64 px. The function gets a Kitbash and fills it.

    hang = height of the axis a piece swings around: it is modelled standing on the floor and gets its pivot there in the file."""
    def reg(fn):
        assert name in KIT, name
        PIECES[name] = dict(fn=fn, atlas=atlas, tile=tile, **opt)
        return fn
    return reg


# --- substances ------------------------------------------------------------------------------------------------------
STONE = dict(base='#6d6b61', dark='#4b4a42', light='#8c897d', edge='#aaa798', edge_amount=.5, tint='#5c5142', tint_amount=.22, streaks=.4, grime_amount=.25, grime_z=(0, .5), metal=0)
GRAIN = {}


def along(mat, axis):
    """Wood grain runs along Z in the toolkit; turn it to 'x' or 'y' (the height used for grime stays)."""
    if axis == 'z':
        return mat
    t = mat.node_tree
    a = next(n for n in t.nodes if n.type == 'ATTRIBUTE' and n.attribute_name == 'mg_pos')
    links = [(ln.to_socket) for ln in a.outputs[1].links if ln.to_node.type != 'SEPXYZ']
    s, c = t.nodes.new('ShaderNodeSeparateXYZ'), t.nodes.new('ShaderNodeCombineXYZ')
    t.links.new(a.outputs[1], s.inputs[0])
    for i, j in enumerate({'x': (2, 1, 0), 'y': (0, 2, 1)}[axis]):
        t.links.new(s.outputs[j], c.inputs[i])
    for sk in links:
        t.links.new(c.outputs[0], sk)
    return mat


# one unwrap attempt and a coarser packing grid: the tiles are small, and the packer is the slowest step of a piece
_pack, _uv = B.pack, B.uv_atlas
B.pack = lambda tri, isl, margin=.004, grid=0: _pack(tri, isl, margin, 208)
B.uv_atlas = lambda lo, texel=None, margin=.006, cone=72, mode='charts', ao=None, want=0: _uv(lo, texel, margin, cone, mode, ao, .28)


# previews render on half of the CPU: Eevee would use the GPU of somebody's desktop
_eevee = V._scene


def _cpu_scene(name, w, h, samples=24, transparent=False):
    sc = _eevee(name, w, h, samples, transparent)
    B.cycles(samples)                                                    # enables the add-on; the settings below are for the new scene
    sc.render.engine = 'CYCLES'
    sc.render.threads_mode, sc.render.threads = 'FIXED', bpy.context.scene.render.threads
    c = sc.cycles
    c.device, c.samples, c.use_adaptive_sampling, c.max_bounces, c.diffuse_bounces, c.glossy_bounces = 'CPU', samples, False, 3, 2, 2
    c.use_denoising, c.denoiser, c.denoising_use_gpu = True, 'OPENIMAGEDENOISE', False
    return sc


V._scene = _cpu_scene


class Mats:
    """Substances by name, made on first use after each reset."""
    TABLE = dict(
        stone=('stone_crypt', STONE),
        stone_dk=('stone_crypt', {**STONE, 'base': '#55544b', 'dark': '#393932', 'light': '#716f64', 'edge': '#918e80'}),
        stone_lt=('stone_crypt', {**STONE, 'base': '#7d7a6e', 'dark': '#58564c', 'light': '#9c998b', 'edge': '#b8b5a5', 'edge_amount': .4}),
        # grime is mud from below, and a bell that hangs has none
        bronze_bell=('bronze', dict(base='#7d673d', dark='#4a3d25', light='#9a7b47', metal=.5, patina='#4a7363', patina_amount=.42, patina_scale=5, edge='#cfb277', grime_amount=0)),
        slate=('stone_crypt', {**STONE, 'base': '#5a5e5d', 'dark': '#3c4140', 'light': '#7a7e7a', 'edge': '#989c96', 'tint': '#4c4a3e'}),
        ice=('stone_wet', dict(base='#54666b', dark='#33454b', light='#8fa3a6', rough=.22, rough_var=.2, edge='#c5d2d2', edge_amount=.6, tint='#26363c', tint_amount=.5, grime_amount=0, pattern=None, streaks=0, bump=.2)),
        earth=('stone_crypt', dict(base='#4a3d31', dark='#2e261f', light='#63533f', edge='#6f5e4a', edge_amount=.25, tint='#3a3a2a', tint_amount=.3, rough=.96, streaks=0, grime_amount=0, bump=.8, micro=70)),
        iron=('rusted_iron', dict(base='#48403a', dark='#2b2826', light='#5f4a3c', tint='#6a4029', tint_amount=.3, metal=.42, edge='#8d857b', edge_amount=.6, edge_metal=.55, patina='#74452b', patina_amount=.35, detail=2, grime_amount=.15)),
        iron_dk=('rusted_iron', dict(base='#37332f', dark='#211f1e', light='#494039', tint='#573524', tint_amount=.25, metal=.42, edge='#847c72', edge_amount=.6, edge_metal=.55, patina='#5f3823', patina_amount=.25, detail=2, grime_amount=.1)),
        # what fell from the walls: warm and lighter than the walls themselves, because the sides of a heap get no light from above
        rub=('stone_crypt', {**STONE, 'base': '#8c826b', 'dark': '#655b47', 'light': '#a89d84', 'edge': '#c4b99e', 'tint': '#7c6a4d', 'tint_amount': .3, 'streaks': .15, 'grime_amount': .12, 'grime_z': (0, .25), 'dirt': '#2e2619', 'dirt_amount': .7}),
        rub_dk=('stone_crypt', {**STONE, 'base': '#786e59', 'dark': '#554b3a', 'light': '#928770', 'edge': '#b3a88d', 'tint': '#6b5a41', 'tint_amount': .3, 'streaks': .15, 'grime_amount': .12, 'grime_z': (0, .25), 'dirt': '#2a2217', 'dirt_amount': .7}),
        rub_lt=('stone_crypt', {**STONE, 'base': '#9d937b', 'dark': '#766b56', 'light': '#b8ad93', 'edge': '#cfc4aa', 'tint': '#86754f', 'tint_amount': .25, 'streaks': .1, 'grime_amount': .1, 'grime_z': (0, .25), 'dirt': '#33291b', 'dirt_amount': .7}),
        dust=('stone_crypt', dict(base='#7d735d', dark='#625842', light='#91866e', edge='#91866e', edge_amount=.2, tint='#64563c', tint_amount=.35, rough=.97, streaks=0, grime_amount=0, dirt='#3a3021', dirt_amount=.5, bump=.6, micro=90)),
        steel=('blackened_steel', dict(metal=.5, base='#4b4d4e', dark='#303234', light='#626463', detail=2, grime_amount=.1)),
        bronze=('bronze', dict(base='#77623a', dark='#493c23', light='#947442', metal=.5, patina='#46705f', patina_amount=.55, edge='#c9ac70', grime_amount=.15)),
        bronze_s=('bronze', dict(base='#7d673c', dark='#4c3f25', light='#9a7a45', metal=.5, patina='#46705f', patina_amount=.35, edge='#cfb277', detail=3, grime_amount=0)),
        gold=('brass', dict(base='#96763f', dark='#5f4a26', light='#b4914f', metal=.5, detail=3, grime_amount=0)),
        wax=('wax', dict(grime_amount=.1, detail=1.5)),
        wax_dk=('wax', dict(base='#a18d64', dark='#6d5a3c', light='#bfae86', edge='#dccfa8', grime_amount=.15, detail=1.5)),
        bone=('bone', dict(grime_amount=.15, detail=1.5)),
        bone_lt=('bone', dict(base='#b3a585', dark='#7e6f54', light='#cfc3a5', edge='#e0d6bb', tint='#7d6a48', tint_amount=.25, grime_amount=.12, detail=1.5)),
        skin=('dead_skin', dict(detail=1.5, grime_amount=.2)),
        linen=('linen', dict(grime_amount=.35, grime_z=(0, .4))),
        linen_dk=('linen', dict(base='#6f6552', dark='#4a4235', light='#8f836a', edge='#a0947a', grime_amount=.35, grime_z=(0, .4))),
        wool=('wool', dict(grime_amount=.35, grime_z=(0, .4))),
        shroud=('linen', dict(base='#a98d63', dark='#5f472e', light='#cbb48a', edge='#dcc8a0', tint='#76552f', tint_amount=.35, dirt='#2b1d10', dirt_amount=.8, grime='#2e2013', grime_amount=.45, grime_z=(0, .14))),
        shroud_st=('linen', dict(base='#4d3320', dark='#2f1e13', light='#6a4a30', edge='#7d5c3e', tint='#3a2416', tint_amount=.4, grime_amount=.2, grime_z=(0, .14))),
        rope_dk=('linen', dict(base='#3d2f21', dark='#20170f', light='#5a4730', edge='#725b3e', grime_amount=.1, detail=2)),
        stone_br=('stone_crypt', {**STONE, 'base': '#a39c88', 'dark': '#7d7664', 'light': '#beb7a3', 'edge': '#d2cbb8', 'edge_amount': .3, 'tint_amount': .15, 'streaks': 0, 'grime_amount': 0}),
        ox=('wool', dict(base='#592320', dark='#371715', light='#74302a', tint='#3a2420', edge='#87503f', grime_amount=.3, grime_z=(0, .5))),
        ox_dk=('wool', dict(base='#38201d', dark='#241614', light='#4a2a25', tint='#2a201c', edge='#5f3f34', grime_amount=.2, grime_z=(0, .3))),
        thread=('linen', dict(base='#8f7444', dark='#66522f', light='#ab8f5b', edge='#bfa56f', tint='#5b4a30', grime_amount=.2, grime_z=(0, .4))),
        ox_worn=('wool', dict(base='#654a3e', dark='#46332c', light='#7f6151', tint='#4c4034', edge='#8d705d', grime_amount=.25, grime_z=(0, .5))),
        thread_worn=('linen', dict(base='#7d6b4b', dark='#594b34', light='#958260', edge='#a08c69', tint='#54483a', grime_amount=.25, grime_z=(0, .4))),
        backing=('linen', dict(base='#6b5c46', dark='#483c2d', light='#85745a', edge='#978568', tint='#4c4030', grime_amount=.3, grime_z=(0, .4))),
        stain=('wool', dict(base='#2a1a17', dark='#1b110f', light='#38241f', tint='#211a16', edge='#3f2a24', grime_amount=.1)),
        rope=('linen', dict(base='#77674f', dark='#4b3f30', light='#988667', grime_amount=.2, detail=2)),
        leather=('leather', dict(grime_amount=.1)),
        clay=('bone', dict(base='#63574a', dark='#443b32', light='#7f7263', tint='#574232', tint_amount=.5, edge='#a08f79', edge_amount=.55, dirt='#1c150f', pattern_dark=.2, rough=.86, grime_amount=.4, grime_z=(0, .3))),
        clay_dk=('bone', dict(base='#3b342d', dark='#28231f', light='#50473d', tint='#33291f', tint_amount=.4, edge='#7d705f', edge_amount=.5, dirt='#15100c', pattern_dark=.2, rough=.88, grime_amount=.3, grime_z=(0, .3))),
        ash=('stone_crypt', dict(base='#6f6a60', dark='#524e47', light='#888276', edge='#8a8478', edge_amount=.2, tint='#4a453d', tint_amount=.4, rough=.97, streaks=0, grime_amount=0, bump=.7, micro=80)),
        root=('wood', dict(base='#665747', dark='#3b3129', light='#8b7a65', edge='#a08d75', edge_amount=.35, tint='#5d4b36', pattern_dark=.45, grime_amount=.2, grime_z=(0, .12), streaks=.2)),
        paper=('linen', dict(base='#b0a283', dark='#8a7c60', light='#cabd9c', edge='#6d5a40', edge_amount=.5, grime_amount=0, pattern=None)),
        coal=('rusted_iron', dict(base='#1d1a18', dark='#100e0d', light='#2e2926', tint='#3c332c', patina=None, metal=0, edge='#5d554c', edge_metal=0, grime_amount=0)),
        void=('stone_crypt', dict(base='#0d0d0b', dark='#060605', light='#161512', edge='#161512', edge_amount=0, tint_amount=0, grime_amount=0, bump=0)),
        bark=('wood', dict(base='#463d35', dark='#26211d', light='#6a5f54', edge='#776b5f', edge_amount=.26, tint='#4b4236', pattern_dark=.5, grime_amount=.2, streaks=.35)),
    )
    WOOD = dict(base='#4b3b2f', dark='#2a211b', light='#69543f', edge='#93795c', edge_amount=.6, grime_amount=.25, grime_z=(0, .35), pattern_dark=.6)
    WOOD_DK = dict(base='#382c24', dark='#1f1814', light='#4f3e31', edge='#7c6650', edge_amount=.55, grime_amount=.2, grime_z=(0, .35), pattern_dark=.55)

    def __init__(self):
        self.c = {}

    def __getattr__(self, k):
        c = self.__dict__['c']
        if k not in c:
            if k.startswith(('wood', 'woodd')):                          # woodx woody woodz, woodd = dark
                dk = k.startswith('woodd')
                c[k] = along(M.wood(k, **(self.WOOD_DK if dk else self.WOOD)), k[-1])
            elif k == 'glow_wax':                                        # the lit rim of a burning candle
                c[k] = M.smart(k, 'wax', base='#dcb878', light='#f0d7a0', dark='#a97b45', detail=1.5, grime_amount=0, emit='#ff9a3c', emit_strength=.55)
            elif k == 'ember':
                c[k] = M.ember(k, '#ff6a24', 1.6)
            elif k == 'wick':
                c[k] = M.ember(k, '#ffb050', 1.0)
            else:
                p, o = self.TABLE[k]
                c[k] = M.smart(k, p, **o)
        return c[k]


m = Mats()


# --- building blocks -------------------------------------------------------------------------------------------------
def rot_to(d):
    """Euler degrees that turn +Z to the direction d."""
    from mathutils import Vector
    return tuple(math.degrees(a) for a in Vector(tuple(map(float, d))).to_track_quat('Z', 'Y').to_euler())


def block(loc, size, rot=(0, 0, 0), seed=0, vx=None, wear=1.0, chips=12, taper=1.0, mat=None, name='block'):
    """Hewn stone: loc = centre of its underside, size = (x, y, z)."""
    lo = min(size)
    s = float(np.clip((size[0] * size[1] * size[2]) ** (1 / 3), .12, 1.2))
    vx = vx or float(np.clip(lo / 9, .008, .02))
    o = S.box(name, (0, 0, size[2] / 2), size, taper=taper, mat=mat or m.stone)
    K.remesh(o, vx)
    K.smooth(o, max(1, int(.018 * s / vx * 2)), .6)
    K.displace(o, .016 * s * wear, 2.4 / s, 2, seed, vector=True)
    if chips:
        K.chip(o, int(chips * wear), (.03 * s, .13 * s), .42 * wear, seed + 1)
    K.displace(o, .008 * s * wear, 9 / s, 3, seed + 2, 'ridged', stretch=(1, 1, 2))
    K.displace(o, .008 * s * wear, 12 / s, 1, seed + 3, 'pits')
    return S.place(o, loc, rot)


def fused(objs, vx, seed=0, wear=.5, scale=.6, chips=30, name='fused', mat=None, smooth=1):
    """Union of shapes, then weathered like stone."""
    o = K.fuse(objs, vx, name, smooth, mat)
    if wear:
        K.erode(o, wear, scale, seed, chips)
    return o


def soften(o, vx=None, it=1, amp=0.0, scale=6, seed=0, kind='ridged', stretch=(1, 1, 1), vamp=0.0, vscale=3):
    if vx:
        K.remesh(o, vx)
    if it:
        K.smooth(o, it)
    if amp:
        K.displace(o, amp, scale, 3, seed, kind, stretch=stretch)
    if vamp:
        K.displace(o, vamp, vscale, 2, seed + 9, vector=True)
    return o


def board(a, b, width, thick, up=(0, 0, 1), seed=0, mat=None, dark=False, ends=(0.0, 0.0), warp=1.0, vx=None, name='board', wear=1.0):
    """Old plank from a to b. up = direction of its broad side. ends = length of the splintered break at a and b (0 = sawn)."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    L = float(np.linalg.norm(b - a))
    r = S.rng(seed + 991)
    vx = vx or float(np.clip(min(width, thick) / 3.2, .0055, .012))
    o = S.box(name, (0, 0, 0), (width, thick, L))
    K.remesh(o, vx)
    p = co(o)
    h = p[:, 2] / L + .5
    for end, k in ((0, ends[0]), (1, ends[1])):
        if k:                                                           # jagged fibres along the grain
            q = np.column_stack([p[:, 0], p[:, 1] * .6, np.zeros(len(p))])
            j = np.clip(.5 + noise.fbm(q, 26, 3, seed + end * 7, .7) * 1.3, 0, 1) * k
            t = h if end == 0 else 1 - h
            sq = np.clip(t, 0, 1) * (1 - j / L) + j / L
            p[:, 2] = ((sq if end == 0 else 1 - sq) - .5) * L
            thin = np.clip(t * L / (k * .9), .25, 1)
            p[:, 1] *= thin
    set_co(o, p)
    K.smooth(o, 1, .5)
    K.displace(o, .0035 * warp + .05 * min(thick, .03), 34, 3, seed, 'ridged', stretch=(1, 1, .05))
    K.displace(o, .009 * warp, 2.2, 2, seed + 3, vector=True)
    if wear:
        K.chip(o, int(9 * wear), (thick * .4, thick * 1.1), .4, seed + 5)
    d = unit(b - a)
    n = unit(np.asarray(up, float) - d * np.dot(up, d))
    s = np.cross(n, d)
    R = np.stack([s, n, d], 1)
    set_co(o, co(o) @ R.T + (a + b) / 2)
    ax = 'xyz'[int(np.argmax(np.abs(d)))]
    set_mat(o, mat or getattr(m, ('woodd' if dark else 'wood') + ax))
    return o


def beam(a, b, w, seed=0, dark=False, ends=(0, 0), up=(0, -1, 0), mat=None, wear=1.2, warp=1.0):
    return board(a, b, w if np.isscalar(w) else w[0], w if np.isscalar(w) else w[1], up, seed, mat, dark, ends, warp, name='beam', wear=wear)


def bar(pts, r, seed=0, seg=8, square=False, mat=None, sub=None, twist=0, name='bar'):
    """Forged bar along points; r number or list."""
    pts = np.asarray(pts, float)
    r = np.full(len(pts), r) if np.isscalar(r) else np.asarray(r, float)
    sq = np.array([(1, .72), (.72, 1), (-.72, 1), (-1, .72), (-1, -.72), (-.72, -1), (.72, -1), (1, -.72)])
    o = S.tube(name, pts, r, seg=seg, sub=sub or max(4, len(pts) * 5), section=sq if square else None, twist=twist, mat=mat or m.iron)
    K.displace(o, float(np.mean(r)) * .16, .5 / float(np.mean(r)), 2, seed, vector=True)
    return o


def hoop(r, z, w, t, loc=(0, 0, 0), seg=48, wob=.004, seed=0, mat=None, rot=(0, 0, 0), arc=360, start=0, name='hoop'):
    """Flat iron band: radius, height, width of the band, thickness."""
    a = np.radians(start + np.linspace(0, arc, seg, endpoint=arc < 360))
    n = noise.fbm(np.stack([np.cos(a), np.sin(a), a * 0], 1), 1.5, 2, seed) * wob * 2
    pts = np.stack([np.cos(a) * (r + n), np.sin(a) * (r + n), z + n * .6], 1)
    sec = np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)])
    o = S.tube(name, pts, np.tile([1.0, 1.0], (seg, 1)), sub=seg, up=(0, 0, 1), closed=arc >= 360, section=sec * (t, w), mat=mat or m.iron)      # the first axis of the section is radial
    return S.place(o, loc, rot)


def rough(o, vx, amp=.003, scale=12, seed=0, dents=0, mat=None):
    """Remesh and hammer a clean primitive."""
    K.remesh(o, vx)
    K.smooth(o, 1)
    K.displace(o, amp, scale, 3, seed)
    if dents:
        K.dent(o, dents, (vx * 4, vx * 12), .16, seed + 1)
    if mat:
        set_mat(o, mat)
    return o


def hit(o, origin, direction, off=0.0):
    """Point where a ray meets a mesh, moved `off` metres back towards the start; None = nothing there."""
    from mathutils.bvhtree import BVHTree
    key = (o.name, len(o.data.vertices), float(co(o)[:, 2].sum()))
    if getattr(hit, 'key', None) != key:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        hit.key, hit.tree = key, BVHTree.FromBMesh(bm)
        bm.free()
    d = unit(direction)
    q = hit.tree.ray_cast(Vector(origin), Vector(d))[0]
    return None if q is None else np.array(q) - d * off


def paint(o, mat, where):
    """Give the faces where(centres, normals) selects another substance."""
    me = o.data
    c, n = np.empty(len(me.polygons) * 3, np.float32), np.empty(len(me.polygons) * 3, np.float32)
    me.polygons.foreach_get('center', c)
    me.polygons.foreach_get('normal', n)
    i = np.zeros(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', i)
    me.materials.append(mat)
    i[where(c.reshape(-1, 3), n.reshape(-1, 3))] = len(me.materials) - 1
    me.polygons.foreach_set('material_index', i)
    return o


class Candles:
    """Candles with a melt pool. Collects flame anchors and the glowing rims."""

    def __init__(self, k):
        self.k = k
        self.wax, self.rim, self.wick = [], [], []

    def add(self, loc, r=.026, h=.12, seed=0, lit=True, drips=5, lean=0.0, long=None):
        """long = (min, max) length of extra drips that run down past the foot."""
        q = S.rng(seed + 17)
        p = np.asarray(loc, float)
        d = unit(np.array([*q.normal(0, .05 + lean, 2), 1.0]))
        top = p + d * h
        self.wax.append(S.candle('c', p, r, h, drips, seed))
        # hollowed, wavy crown
        c = S.tube('crown', [top - d * r * .5, top - d * r * .05], [r * 1.0, r * 1.14], seg=12, sub=4)
        self.wax.append(c)
        if long:
            a = q.uniform(0, 6.28, 4)
            self.wax.append(S.wax_drips('ld', [p + (math.cos(x) * r * 1.5, math.sin(x) * r * 1.5, .004) for x in a], long, (r * .2, r * .42), seed + 5))
        if lit:
            self.rim.append(S.ball('rim', top - d * r * .12, (r * .82, r * .82, r * .3), seg=10, mat=m.glow_wax))
            self.wick.append(S.tube('wick', [top - d * r * .2, top + d * r * .55 + (r * .1, 0, 0)], [r * .1, r * .07], seg=5, sub=4, mat=m.coal))
            self.k.flame(top + d * r * .62)

    def pool(self, loc, r, seed=0, squash=(1, 1), h=.02, lobes=7):
        """Puddle of set wax: one flat cushion with a slow, uneven outline and a few blunt tongues (lobes = how many it may have)."""
        q = S.rng(seed + 5)
        n = 40
        a = np.linspace(0, 2 * np.pi, n, endpoint=False)
        R = 1 + sum(w * np.sin(f * a + q.uniform(0, 6.28)) for f, w in ((2, .09), (3, .07), (5, .035)))
        for _ in range(max(1, lobes // 3)):
            d = (a - q.uniform(0, 6.28) + np.pi) % (2 * np.pi) - np.pi
            R = R + q.uniform(.14, .30) * np.exp(-(d / q.uniform(.20, .30)) ** 2)
        R = R / R.max() * r * 1.06
        p = np.asarray(loc, float)
        rings = []
        for f, z in ((.05, -.6), (.96, -.6), (1.0, .05), (.97, .55), (.86, .88), (.55, 1.0), (.05, 1.02)):
            rings.append(p + np.stack([np.cos(a) * R * f * squash[0], np.sin(a) * R * f * squash[1], np.full(n, z * h)], 1))
        v, f = S._skin(rings, False, True)
        self.wax.append(S._fix(mg.util.new_obj('pool', v, f, None)))

    def finish(self, name='wax', tris=500, vx=.0055, texel=1.0, mat=None, wickt=60):
        w = K.fuse(self.wax, vx, name, 1)
        e = vx * 1.3                                                       # close the slits between runs: they bake to black cracks
        S.deform(w, lambda p, n: p + n * e)
        K.remesh(w, vx)
        S.deform(w, lambda p, n: p - n * e)
        K.displace(w, vx * .7, 16, 3, 3)
        set_mat(w, mat or m.wax)
        self.k.add(name, w, tris, texel=texel, sharp=None)
        if self.rim:
            self.k.add(name + '_rim', self.rim, len(self.rim) * 20, texel=.8, sharp=None)
            self.k.add(name + '_wick', self.wick, len(self.wick) * 12, texel=.5, sharp=None)


TURN = (-1, -1, 1)                                                       # half a turn around the pivot


class Kitbash:
    """What a builder fills: parts and flames."""

    def __init__(self, name):
        self.name = name
        self.size = KIT[name]
        self.parts, self.flames = [], []

    def add(self, name, high, tris, texel=1.0, voxel=None, sharp=48, bottom=True, cage=None, low=None, twin=False):
        """sharp: angle of hard edges in the low mesh (None = all smooth). bottom=True drops faces that lie on the ground.

        twin=True: the piece has this part twice, the second time turned half around the pivot. Both share one bake, and nobody sees the same side of both."""
        if isinstance(high, (list, tuple)):
            high = join([apply_mods(h) for h in high], name)
        apply_mods(high)
        if len(high.data.polygons) < 6:
            raise ValueError(f'{self.name}/{name}: the model is empty (a boolean ate it?)')
        if low:                                                           # hand-made low meshes: the chart code wants triangles
            bm = bmesh.new()
            bm.from_mesh(low.data)
            bmesh.ops.triangulate(bm, faces=bm.faces[:])
            bm.to_mesh(low.data)
            bm.free()
        self.parts.append(dict(name=name, high=high, tris=tris, texel=texel, voxel=voxel, sharp=sharp, bottom=bottom, cage=cage, low=low, twin=twin))
        return high

    def tris(self, lows=None):
        """Triangles of the finished piece."""
        return sum(tri_count(p['low'] or lows[id(p)]) * (1 + p['twin']) for p in self.parts)

    def flame(self, p):
        self.flames.append(np.asarray(p, float))

    def fit(self, keep=(False, False), max_stretch=.18):
        """Scale all parts to the exact contract size. keep = leave the pivot where it is on x / y (else centre the footprint)."""
        lo, hi = np.full(3, 1e9), np.full(3, -1e9)
        for p in self.parts:
            v = co(p['low'] if p['low'] and PIECES[self.name].get('tall') == 0 else p['high'])   # rugs: the low mesh cuts the cloth to size
            if p['twin']:
                v = np.concatenate([v, v * TURN])
            lo, hi = np.minimum(lo, v.min(0)), np.maximum(hi, v.max(0))
        want = np.array(self.size)
        want[2] = PIECES[self.name].get('tall', want[2]) or hi[2]        # the height it really gets, within the allowance of the spec; 0 = as modelled
        have = np.array([hi[0] - lo[0], hi[1] - lo[1], hi[2]])
        k = want / have
        log(f'{self.name}: modelled {have.round(3)} for {want}, scale {k.round(3)}, below ground {lo[2]:.3f}')
        if abs(k - 1).max() > max_stretch and self.size[2] > .06:
            raise ValueError(f'{self.name}: size off by {k.round(2)}')
        off = np.array([0 if keep[0] else (lo[0] + hi[0]) / 2, 0 if keep[1] else (lo[1] + hi[1]) / 2, 0])
        for p in self.parts:
            for o in (p['high'], p['low']):
                if o:
                    v = (co(o) - off) * k
                    if self.size[2] > .06:                                   # only outdoor pieces reach deep into the ground
                        v[:, 2] = np.maximum(v[:, 2], -SINK.get(self.name, min(.05, .06 * want[2])))
                    set_co(o, v)
        self.flames = [(f - off) * k for f in self.flames]
        return k


# --- low meshes ------------------------------------------------------------------------------------------------------
def make_low(p, limit=None):
    hi = p['high']
    lo = B.make_low(hi, p['tris'], p['voxel'], True)
    bm = bmesh.new()
    bm.from_mesh(lo.data)
    if p['bottom']:
        dead = [f for f in bm.faces if f.normal.z < -.5 and all(v.co.z < .014 for v in f.verts)]
        if dead and len(dead) < len(bm.faces) * .8:
            bmesh.ops.delete(bm, geom=dead, context='FACES')
    if p['sharp']:
        lim = math.radians(p['sharp'])
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0) > lim:
                e.smooth = False
    bm.to_mesh(lo.data)
    bm.free()
    return lo


def build(names):
    """Model, bake and save pieces: bake/<name>.blend (low mesh, flames) and their texture tiles.

    All pieces of one call share the Cycles passes (each piece stands alone while AO is computed, all parts are pulled apart for the maps):
    on a busy machine the passes cost far more than the modelling.
    """
    mg.reset()
    m.c.clear()
    kits, parts, ok = [], [], []
    for n in names:
        try:
            k = Kitbash(n)
            before = set(bpy.data.objects)
            PIECES[n]['fn'](k)
            k.fit(PIECES[n].get('keep', (False, False)), PIECES[n].get('stretch', .18))
        except Exception:
            traceback.print_exc()
            for o in set(bpy.data.objects) - before:
                bpy.data.objects.remove(o, do_unlink=True)
            continue
        kits.append(k)
        made = {id(p): make_low(p) for p in k.parts if not p['low']}
        for _ in range(4):                                                # over the budget: every part gives its share
            have = k.tris(made)
            if have <= BUDGET.get(n, 8000):
                break
            for p in k.parts:
                if not p['low']:
                    p['tris'] = int(p['tris'] * BUDGET[n] / have * .97)
                    bpy.data.objects.remove(made[id(p)], do_unlink=True)
                    made[id(p)] = make_low(p)
        for j, p in enumerate(k.parts):
            h = p['high']
            if not len(h.data.materials) or any(x is None for x in h.data.materials):
                raise ValueError(f"{n}/{p['name']}: empty material slot")
            K.finish(h)
            mg.util.set_attr(h, 'mg_pos', co(h))
            lo = p['low'] = p['low'] or made[id(p)]
            _ext(p)
            for o in (h, lo):
                o.data.attributes.new('mg_part', 'INT', 'POINT').data.foreach_set('value', np.full(len(o.data.vertices), len(parts), np.int32))
            p['piece'], p['local'] = len(kits) - 1, j
            parts.append(p)
        log(f"{n}: high {sum(tri_count(p['high']) for p in k.parts)} low {k.tris()}")
        if k.tris() > BUDGET.get(n, 8000):
            log('  ' + ', '.join(f"{p['name']} {tri_count(p['low'])} for {p['tris']}" for p in k.parts))
            raise ValueError(f'{n}: over its budget of {BUDGET[n]} triangles')
    if not kits:
        raise SystemExit('nothing built')
    # AO: every piece on the floor in a slot of its own
    slot, x = [], 0.0
    for k in kits:
        r = max(k.size[0], k.size[1]) * .75 + .6
        x += r
        slot.append(x)
        x += r
    slot = [s - x / 2 for s in slot]
    pid = np.array([p['piece'] for p in parts])
    HI = join([p['high'] for p in parts], 'HI')
    hp, hpart = co(HI), get_attr(HI, 'mg_part')
    lift = np.array([PIECES[k.name].get('hang', 0) for k in kits])       # no shade from the floor on what hangs high above it
    set_co(HI, hp + np.outer(np.array(slot)[pid[hpart]], (1, 0, 0)) + np.outer(lift[pid[hpart]], (0, 0, 1)))
    for p in parts:
        p['low'].hide_render = True
    B.vertex_ao(HI, 32, .5, True)
    ao = get_attr(HI, 'mg_ao')[:, 0]
    # low meshes: one per piece, own UV square
    tiles, los = [], []
    for i, k in enumerate(kits):
        d = PIECES[k.name]
        px = d['tile'] * UNIT
        lo = join([p['low'] for p in k.parts], k.name)
        gl = get_attr(lo, 'mg_part').copy()
        lp = co(lo)
        w = np.empty(len(lp))
        for g in np.unique(gl):
            sel = np.nonzero(hpart == g)[0]
            sel = sel[::max(1, len(sel) // 6000)]
            kd = KDTree(len(sel))
            for j, q in enumerate(sel):
                kd.insert(hp[q], int(q))
            kd.balance()
            for v in np.nonzero(gl == g)[0]:
                w[v] = ao[kd.find(lp[v])[1]]
        set_int(lo, 'mg_part', gl - gl.min())
        B.uv_atlas(lo, [p['texel'] for p in k.parts], max(.005, 3.2 / px), d.get('cone', 66), 'charts', w)
        set_int(lo, 'mg_part', gl)
        los.append(lo)
        tiles.append(d['tile'])
    n, where = _shelf(tiles)
    size = n * UNIT
    keep = []
    for k, lo, t, (tx, ty) in zip(kits, los, tiles, where):
        keep.append(dup(lo, k.name + '_keep'))
        me = lo.data
        uv = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers[0].uv.foreach_get('vector', uv)
        me.uv_layers[0].uv.foreach_set('vector', (uv.reshape(-1, 2) * t / n + (tx / n, ty / n)).astype(np.float32).ravel())
    LO = join(los, 'LO')
    # pull all parts apart
    off, x = [], 0.0
    for g in range(len(parts)):
        q = hp[hpart == g][:, 0]
        off.append(x - q.min())
        x += float(np.ptp(q)) + .3
    off = np.array(off)
    set_co(HI, hp + np.outer(off[hpart], (1, 0, 0)))
    set_co(LO, co(LO) + np.outer(off[get_attr(LO, 'mg_part')], (1, 0, 0)))
    imgs, emax = _passes(HI, LO, size)
    BAKE.mkdir(parents=True, exist_ok=True)
    for k, lo, t, (tx, ty) in zip(kits, keep, tiles, where):
        s = (slice(ty * UNIT, (ty + t) * UNIT), slice(tx * UNIT, (tx + t) * UNIT))
        for w, a in imgs.items():
            _save_tile(a[s], BAKE / f'{k.name}_{w}.png', w)
        e = 'emissive' in imgs and imgs['emissive'][s].max() > .02
        add_twins(lo, [g for g, p in enumerate(parts) if p['twin'] and kits[p['piece']] is k])
        v = co(lo)
        lo.data.name = k.name
        lo.data.materials.clear()
        for a in [a.name for a in lo.data.attributes if a.name.startswith('mg_')]:
            lo.data.attributes.remove(lo.data.attributes[a])
        lo['props'] = json.dumps(dict(flames=[[round(float(c), 4) for c in f] for f in k.flames], tris=tri_count(lo), px=t * UNIT, area=float(sum(q.area for q in lo.data.polygons)), emit=emax if e else 0.0,
                                      min=v.min(0).round(4).tolist(), max=v.max(0).round(4).tolist()))
        old = bpy.data.objects.get(k.name)
        if old and old != lo:
            old.name = k.name + '_old'
        lo.name = k.name
        lo.hide_render = False
        bpy.data.libraries.write(str(BAKE / f'{k.name}.blend'), {lo}, compress=True)
        ok.append(k.name)
        log(f"=== {k.name} done: {tri_count(lo)} tris, {t * UNIT}px, {len(k.flames)} flames")
    if len(ok) < len(names):
        raise SystemExit(f'failed: {sorted(set(names) - set(ok))}')


def add_twins(lo, ids):
    """Second copy of these parts, turned half around the pivot, on the same texels."""
    if not ids:
        return
    bm = bmesh.new()
    bm.from_mesh(lo.data)
    part = bm.verts.layers.int['mg_part']
    geom = [f for f in bm.faces if f.verts[0][part] in ids]
    new = bmesh.ops.duplicate(bm, geom=geom + list({x for f in geom for x in (*f.edges, *f.verts)}))['geom']
    for v in new:
        if isinstance(v, bmesh.types.BMVert):
            v.co = v.co * Vector(TURN)
    bm.to_mesh(lo.data)
    bm.free()


def set_int(o, name, a):
    o.data.attributes[name].data.foreach_set('value', np.asarray(a, np.int32))


def _ext(p):
    """Ray length of the bake per part, from the distance between the high and the low surface."""
    h, lo = p['high'], p['low']
    lo.data.calc_loop_triangles()
    bvh = BVHTree.FromPolygons([v.co for v in lo.data.vertices], [t.vertices for t in lo.data.loop_triangles])
    hp = co(h)
    d = np.array([(bvh.find_nearest(Vector(q))[3] or 0) for q in hp[np.linspace(0, len(hp) - 1, min(len(hp), 1500)).astype(int)]])
    ext = p['cage'] or min(.05, float(np.percentile(d, 98.5) * 1.35 + .003))
    mg.util.set_attr(lo, 'mg_ext', np.full(len(lo.data.vertices), ext))


def _shelf(tiles):
    """Pack squares (in units) into the smallest square of whole units."""
    n = max(max(tiles), math.ceil(math.sqrt(sum(t * t for t in tiles))))
    while True:
        occ, pos = np.zeros((n, n), bool), {}
        for i in sorted(range(len(tiles)), key=lambda i: -tiles[i]):
            t = tiles[i]
            hit = next(((x, y) for y in range(n - t + 1) for x in range(n - t + 1) if not occ[y:y + t, x:x + t].any()), None)
            if hit is None:
                break
            occ[hit[1]:hit[1] + t, hit[0]:hit[0] + t] = True
            pos[i] = hit
        if len(pos) == len(tiles):
            return n, [pos[i] for i in range(len(tiles))]
        n += 1


def _passes(HI, LO, size):
    cage = dup(LO, 'cage')
    set_co(cage, co(cage) + normals(LO) * get_attr(LO, 'mg_ext')[:, None])
    cage.hide_render = True
    LO.hide_render = False
    sc = B.cycles(4)
    bk = sc.render.bake
    bk.target, bk.use_selected_to_active, bk.use_cage, bk.cage_object = 'IMAGE_TEXTURES', True, True, cage
    bk.margin, bk.margin_type, bk.use_clear, bk.max_ray_distance = 6, 'EXTEND', True, 0.0
    bk.normal_space, bk.normal_g = 'TANGENT', 'POS_Y'
    mat = bpy.data.materials.new('target')
    LO.data.materials.clear()
    LO.data.materials.append(mat)
    LO.data.polygons.foreach_set('material_index', np.zeros(len(LO.data.polygons), np.int32))
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = tex
    mats = [x for x in HI.data.materials if x]
    emax = max(B._principled(x).inputs['Emission Strength'].default_value for x in mats)
    out = {}
    for what, kind, smp in [('color', 'EMIT', 4), ('orm', 'EMIT', 3), ('normal', 'NORMAL', 4)] + ([('emissive', 'EMIT', 3)] if emax > 0 else []):
        im = bpy.data.images.new(what, size, size, alpha=False)
        im.colorspace_settings.name = 'sRGB' if what in ('color', 'emissive') else 'Non-Color'
        tex.image = im
        sc.cycles.samples = smp
        back = B._route(mats, what, .7, .14, emax) if kind == 'EMIT' else (lambda: None)
        mg.util.select([HI, LO], LO)
        bpy.ops.object.bake(type=kind)
        back()
        a = np.empty(size * size * 4, np.float32)
        im.pixels.foreach_get(a)
        out[what] = a.reshape(size, size, 4)[..., :3].copy()
        bpy.data.images.remove(im)
        log(f'baked {what} {size}px')
    return out, float(emax)


def _save_tile(a, path, what):
    h, w = a.shape[:2]
    im = bpy.data.images.new('t', w, h, alpha=False)
    im.colorspace_settings.name = 'sRGB' if what in ('color', 'emissive') else 'Non-Color'
    im.pixels.foreach_set(np.concatenate([a, np.ones((h, w, 1), np.float32)], 2).astype(np.float32).ravel())
    im.filepath_raw, im.file_format = str(path), 'PNG'
    im.save()
    bpy.data.images.remove(im)


# --- atlas -----------------------------------------------------------------------------------------------------------
def _pack_squares(sz, N, tries=2000):
    """Squares into an N x N grid: first fit in falling size, then seeded shuffles of that order until all fit, then the search for nearly full atlases."""
    r = np.random.default_rng(1)
    for k in range(tries):
        key = {n: -sz[n] + (r.normal(0, .4 * (k % 7)) if k else 0) for n in sorted(sz)}
        occ, out = np.zeros((N, N), bool), {}
        for n in sorted(sz, key=lambda n: (key[n], n)):
            t = sz[n]
            I = np.pad(np.cumsum(np.cumsum(occ, 0), 1), ((1, 0), (1, 0)))
            w = np.argwhere((I[t:, t:] - I[:-t, t:] - I[t:, :-t] + I[:-t, :-t]) == 0)
            if not len(w):
                break
            y, x = w[0] if k % 2 == 0 else w[np.argmin(np.maximum(w[:, 0], w[:, 1]) * 100 + w.sum(1))]
            occ[y:y + t, x:x + t] = True
            out[n] = (int(x), int(y), t)
        else:
            return out
    return _pack_tight(sz, N)


def _pack_tight(sz, N, seeds=20000, limit=1000):
    """The lowest gap of the skyline takes a square, or is given up while there are units to lose. Many short searches: a bad start is never repaired."""
    spare = N * N - sum(t * t for t in sz.values())
    for seed in range(seeds if spare >= 0 else 0):
        r = np.random.default_rng(seed)
        flush = 4 * (seed % 2)                                            # every other search likes squares that close a gap exactly
        sky, out, steps = [0] * N, {}, 0

        def go(spare):
            nonlocal steps
            steps += 1
            if len(out) == len(sz) or steps > limit:
                return len(out) == len(sz)
            y = min(sky)
            x = e = sky.index(y)
            while e < N and sky[e] == y:
                e += 1
            left, right = sky[x - 1] if x else N, sky[e] if e < N else N
            sizes = {sz[n]: n for n in sorted(sz) if n not in out and sz[n] <= min(e - x, N - y)}
            order = {t: t + 6 * r.random() + flush * ((t == e - x) + (y + t == left)) for t in sorted(sizes)}
            for t in sorted(order, key=order.get, reverse=True):
                sky[x:x + t], out[sizes[t]] = [y + t] * t, (x, y, t)
                if go(spare):
                    return True
                del out[sizes[t]]
                sky[x:x + t] = [y] * t
            up = min(left, right)
            if (up - y) * (e - x) > spare:
                return False
            sky[x:e] = [up] * (e - x)
            if go(spare - (up - y) * (e - x)):
                return True
            sky[x:e] = [y] * (e - x)
            return False
        if go(spare):
            return out
    raise ValueError(f'does not fit: {sum(v * v for v in sz.values())} of {N * N} units')


def layout():
    """{piece: (atlas, x, y, n)} in units of 64 px. Raises when an atlas is over-full."""
    out = {}
    for at in ATLASES:
        N = SIZE[at] // UNIT
        sz = {n: d['tile'] for n, d in PIECES.items() if d['atlas'] == at}
        out.update({n: (at, *v) for n, v in _pack_squares(sz, N).items()})
        log(f'atlas {at}: {sum(v * v for v in sz.values())} of {N * N} units used')
    return out


def resize(a, px):
    """Square image to px x px: bilinear, four samples per texel when it shrinks."""
    n = a.shape[0]
    if n == px:
        return a
    out = 0
    sub = (-.25, .25) if n > px else (0,)
    for dy in sub:
        for dx in sub:
            q = []
            for d in (dy, dx):
                f = np.clip((np.arange(px) + .5 + d) * n / px - .5, 0, n - 1)
                i = np.minimum(f.astype(int), n - 2)
                q.append((i, (f - i).astype(np.float32)))
            (iy, fy), (ix, fx) = q
            fy, fx = fy[:, None, None], fx[None, :, None]
            out = out + (a[iy][:, ix] * (1 - fx) + a[iy][:, ix + 1] * fx) * (1 - fy) + (a[iy + 1][:, ix] * (1 - fx) + a[iy + 1][:, ix + 1] * fx) * fy
    return out / len(sub) ** 2


def pixels(path):
    im = bpy.data.images.load(str(path))
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)[..., :3]


def fill(a, mask):
    """Pull-push: spread the baked colours over the empty texels, so that mip levels never mix in black."""
    lv = [(a * mask[..., None], mask.astype(np.float32))]
    while lv[-1][1].shape[0] > 1 and lv[-1][1].shape[0] % 2 == 0:
        c, w = lv[-1]
        s = lambda x: x[0::2, 0::2] + x[1::2, 0::2] + x[0::2, 1::2] + x[1::2, 1::2]
        c, w = s(c), s(w)
        k = np.where(w > 0, 1 / np.maximum(w, 1e-6), 0)
        lv.append((c * k[..., None], (w > 0).astype(np.float32)))
    c, w = lv[-1]
    c = np.where(w[..., None] > 0, c, c[w > 0].mean(0) if (w > 0).any() else 0)
    for fc, fw in reversed(lv[:-1]):
        up = c.repeat(2, 0).repeat(2, 1)
        c = np.where(fw[..., None] > 0, fc, up)
    return c


METAL_MAX = .55                                                          # the engine has no environment map: full metal would be black


def load_low(name):
    with bpy.data.libraries.load(str(BAKE / f'{name}.blend')) as (src, dst):
        dst.objects = [name]
    o = dst.objects[0]
    bpy.context.scene.collection.objects.link(o)
    return o, json.loads(o['props'])


def dress(o, info):
    """Preview material from the piece's own tiles."""
    imgs = {}
    for w in ('color', 'orm', 'normal') + (('emissive',) if info['emit'] else ()):
        im = bpy.data.images.load(str(BAKE / f'{o.name.split(".")[0]}_{w}.png'))
        im.colorspace_settings.name = 'sRGB' if w in ('color', 'emissive') else 'Non-Color'
        imgs[w] = im
    mat = bpy.data.materials.new('dress')
    B.gltf_material(mat, imgs, info['emit'])
    o.data.materials.clear()
    o.data.materials.append(mat)
    return o


def assemble(names=None, path=None, file='props'):
    """Compose the atlases of one file from the tiles and write the GLB."""
    path = path or OUT.with_name(f'{file}.glb')
    own = FILES[file]
    wanted = [n for n in IN_FILE if FILE_OF[n] == file]
    lay = layout()
    names = [n for n in wanted if n in PIECES and (BAKE / f'{n}.blend').exists() and (names is None or n in names)]
    mg.reset()
    EMIT = 1.6
    canvas = {}
    objs, flames, nf, rep = [], [], 0, {}
    for at in own:
        N = SIZE[at]
        canvas[at] = dict(color=np.zeros((N, N, 3), np.float32), orm=np.zeros((N, N, 3), np.float32), normal=np.full((N, N, 3), (.5, .5, 1), np.float32), emissive=np.zeros((N, N, 3), np.float32))
        canvas[at]['orm'][...] = (1, .8, 0)
    mats = {at: bpy.data.materials.new('props_' + at) for at in own}
    for n in names:
        at, x, y, t = lay[n]
        o, info = load_low(n)
        o.data.validate()                                                 # decimation can leave the same face twice
        info['tris'] = tri_count(o)
        set_co(o, co(o) - (0, 0, PIECES[n].get('hang', 0)))
        px = t * UNIT
        im = {w: pixels(BAKE / f'{n}_{w}.png') for w in ('color', 'orm', 'normal')}
        mask = im['orm'][..., 1] > .01
        if im['color'].shape[0] != px:
            log(f'{n}: baked at {im["color"].shape[0]} px, tile {px} px')
        sl = (slice(y * UNIT, y * UNIT + px), slice(x * UNIT, x * UNIT + px))
        for w, a in im.items():
            canvas[at][w][sl] = resize(fill(a, mask), px)
        if info['emit']:                                                  # strengths are linear, pixels are sRGB coded
            e = pixels(BAKE / f'{n}_emissive.png')
            canvas[at]['emissive'][sl] = np.clip(resize(e * mask[..., None], px) * (info['emit'] / EMIT) ** (1 / 2.2), 0, 1)
        me = o.data
        uv = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers[0].uv.foreach_get('vector', uv)
        uv = uv.reshape(-1, 2) * (t * UNIT / SIZE[at]) + (x * UNIT / SIZE[at], y * UNIT / SIZE[at])
        me.uv_layers[0].uv.foreach_set('vector', uv.astype(np.float32).ravel())
        me.materials.clear()
        me.materials.append(mats[at])
        for a in [a.name for a in me.attributes if a.name.startswith('mg_')]:
            me.attributes.remove(me.attributes[a])
        for c in list(o.keys()):
            del o[c]
        o.name, me.name = n, n
        objs.append(o)
        for f in info['flames']:
            nf += 1
            e = bpy.data.objects.new(f'flame_{nf}', None)
            bpy.context.scene.collection.objects.link(e)
            e.parent = o
            e.location = f
            e.empty_display_size = .05
            flames.append(e)
        rep[n] = info
    for at in own:
        c = canvas[at]
        N = SIZE[at]
        c['orm'][..., 2] = np.minimum(c['orm'][..., 2], METAL_MAX)
        imgs = {}
        for w, a in c.items():
            if w == 'emissive' and (at not in GLOW or a.max() < .02):
                continue
            px = GLOW[at] if w == 'emissive' else N
            if px < N:
                a = a.reshape(px, N // px, px, N // px, 3).mean((1, 3))
            i = bpy.data.images.new(f'props_{at}_{w}', px, px, alpha=False)
            i.colorspace_settings.name = 'sRGB' if w in ('color', 'emissive') else 'Non-Color'
            i.pixels.foreach_set(np.concatenate([a, np.ones((px, px, 1), np.float32)], 2).astype(np.float32).ravel())
            i.filepath_raw = str(WORK / f'atlas_{at}_{w}.png')
            i.file_format = 'PNG'
            i.save()
            imgs[w] = i
        B.gltf_material(mats[at], imgs, EMIT if 'emissive' in imgs else 0)
    path = pathlib.Path(path)
    tmp = WORK / f'{file}_new.glb'
    X.static(objs + flames, tmp, 88)
    slim(tmp)
    check(tmp, rep)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(tmp.read_bytes())
    log(f'{path}: {path.stat().st_size / 1e6:.2f} MB, {len(objs)} pieces, {sum(r["tris"] for r in rep.values())} triangles, {nf} flames')
    missing = [n for n in wanted if n not in rep]
    if missing:
        log('MISSING', missing)
    return rep


HANGS = ('torch_wall', 'banner_wall', 'cage_hanging', 'chandelier_fallen', 'chest_lid', 'banner_field', 'candelabra', 'fence_iron', 'fence_bent', 'bell_standing_bell')


def shade_feet(path):
    """Vertex colours: tall pieces darken where they meet the floor, as the walls of arch.glb do. The game multiplies them into the base colour."""
    g = X.Glb(path)
    J, bin_ = g.j, bytearray(g.bin[:g.j['buffers'][0]['byteLength']])
    for i, n in enumerate(g.nodes):
        name = n.get('name', '')
        if 'mesh' not in n or name in HANGS or KIT.get(name, (0, 0, 0))[2] < .7:
            continue
        for q in J['meshes'][n['mesh']]['primitives']:
            v, nr = g.acc(q['attributes']['POSITION']), g.acc(q['attributes']['NORMAL'])
            H = min(.55, .30 * KIT[name][2])
            foot = 1 - mg.util.smoothstep(0, H, v[:, 1] + noise.fbm(v, 2.4, 2, 5) * .3 * H)
            c = 1 - .42 * foot * (1 - .55 * np.clip(nr[:, 1], 0, 1))
            rgba = np.column_stack([c, c * (1 - .02 * foot), c * (1 - .06 * foot), np.ones(len(c))])
            while len(bin_) % 4:
                bin_.append(0)
            J['bufferViews'].append(dict(buffer=0, byteOffset=len(bin_), byteLength=len(c) * 4, target=34962))
            bin_ += (np.clip(rgba, 0, 1) * 255 + .5).astype(np.uint8).tobytes()
            J['accessors'].append(dict(bufferView=len(J['bufferViews']) - 1, componentType=5121, normalized=True, count=len(c), type='VEC4'))
            q['attributes']['COLOR_0'] = len(J['accessors']) - 1
    while len(bin_) % 4:
        bin_.append(0)
    J['buffers'][0]['byteLength'] = len(bin_)
    j = json.dumps(J, separators=(',', ':')).encode()
    j += b' ' * (-len(j) % 4)
    import struct
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(j) + len(bin_)) + struct.pack('<I4s', len(j), b'JSON') + j + struct.pack('<I4s', len(bin_), b'BIN\0') + bytes(bin_))


def slim(path):
    """The one place that touches the finished file."""
    shade_feet(path)
    if path.stat().st_size > 16e6:
        log(f'WARNING {path.stat().st_size / 1e6:.1f} MB is over the 16 MB limit')


def check(path, rep):
    g = X.Glb(path)
    bad = []
    if len(g.j.get('materials', [])) > 3:
        bad.append(f"{len(g.j['materials'])} materials")
    for n, r in rep.items():
        i = g.names.index(n)
        v = np.concatenate([g.acc(p['attributes']['POSITION']) for p in g.j['meshes'][g.nodes[i]['mesh']]['primitives']])
        v[:, 1] += PIECES[n].get('hang', 0)
        have = np.array([np.ptp(v[:, 0]), np.ptp(v[:, 2]), v[:, 1].max()])
        off = abs(have / np.array(KIT[n]) - 1)
        if n in LOOSE:
            off = np.where(abs(have - KIT[n]) > .049, off, 0)
        if (off > .08).any() and (abs(have - KIT[n]) > .012).any():
            bad.append(f'{n}: {have.round(3)} instead of {KIT[n]}')
        if v[:, 1].min() < -SINK.get(n, .05) - .02:
            bad.append(f'{n}: reaches {v[:, 1].min():.2f} into the ground')
        if r['tris'] > BUDGET.get(n, 8000):
            bad.append(f"{n}: {r['tris']} triangles, budget {BUDGET[n]}")
        if set(g.nodes[i]) & {'rotation', 'scale'}:
            bad.append(f'{n}: transform not applied')
        ch = [g.names[c] for c in g.nodes[i].get('children', [])]
        if len(ch) != len(r['flames']) or any(not c.startswith('flame_') for c in ch):
            bad.append(f'{n}: flames {ch}')
    if bad:
        raise AssertionError('\n  '.join(bad))
    log('check OK')


# --- previews --------------------------------------------------------------------------------------------------------
def peek(names, out, cell=420, cols=4, yaws=(25, 205), pitch=V.PITCH, title=True, exposure=0.0):
    """Contact sheet: every piece alone, framed, once per yaw. Uses the saved lows and their own tiles."""
    tiles = []
    for n in names:
        mg.reset()
        o, info = load_low(n)
        dress(o, info)
        snap = V._snap([o])
        v = V._verts(snap[0])
        for yaw in yaws:
            sc = V._scene(f'p{yaw}', cell, cell, 16)
            sc.view_settings.exposure = exposure
            V._rig_lights(sc)
            V._ground(sc, plain=False)
            V._put(sc, snap, 0, yaw)
            for f in info['flames']:
                c, s_ = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
                V._light(sc, 'POINT', '#ffa04d', 9, loc=(f[0] * c - f[1] * s_, f[0] * s_ + f[1] * c, f[2] + .08), size=.03)
            p = math.radians(pitch)
            c, s_ = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
            x, y = v[:, 0] * c - v[:, 1] * s_, v[:, 0] * s_ + v[:, 1] * c
            w = v[:, 2] * math.cos(p) + y * math.sin(p)
            view = max(np.ptp(w), np.ptp(x)) * 1.12
            from mathutils import Vector
            mid = float(w.max() + w.min()) / 2
            cx = float(x.max() + x.min()) / 2
            V._camera(sc, (cx, 0, mid / math.cos(p)), pitch=pitch, ortho=view)
            if title and yaw == yaws[0]:
                up, fw = Vector((0, math.sin(p), math.cos(p))), Vector((0, -math.cos(p), math.sin(p)))
                V._label(sc, f'{n}  {info["tris"]}t {info["px"]}px', Vector((cx - view * .48, 0, mid / math.cos(p))) + up * view * .455 + fw * 6, view * .042, pitch)
            tiles.append(V._render(sc))
    while len(tiles) % cols:
        tiles.append(np.zeros_like(tiles[0]))
    rows = [np.concatenate(tiles[i:i + cols], 1) for i in range(0, len(tiles), cols)]
    V._save(np.concatenate(rows, 0), out)
    log(f'peek {out}')


def game_view(names, out, width=1920, height=1080, cols=9, yaw=20):
    """All pieces on the floor through the game camera at true 1080p size (rows further back are a little smaller)."""
    mg.reset()
    items = []
    for n in names:
        o, info = load_low(n)
        dress(o, info)
        items.append((n, V._snap([o]), info))
        o.hide_render = True
    sc = V._scene('game', width, height, 24)
    sc.view_settings.exposure = -.3
    V._rig_lights(sc, 5)
    V._ground(sc)
    x = y = 0.0
    row, rows, W = [], [], 17.0
    for it in items:
        w = max(KIT[it[0]][0], KIT[it[0]][1]) * 1.12 + .25
        if x + w > W:
            rows.append((row, x))
            row, x = [], 0.0
        row.append((it, x + w / 2))
        x += w
    rows.append((row, x))
    y = 5.5
    for row, w in rows:
        dep = max(KIT[i[0][0]][1] for i in row)
        top = max(KIT[i[0][0]][2] for i in row)
        y -= dep / 2
        for (n, s, info), cx in row:
            V._put(sc, s, cx - w / 2, yaw, y=y)
            for f in info['flames'][:4]:
                c, s_ = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
                V._light(sc, 'POINT', '#ffa04d', 14, loc=(cx - w / 2 + f[0] * c - f[1] * s_, y + f[0] * s_ + f[1] * c, f[2] + .08), size=.03)
        y -= dep / 2 + .5 + top * .35
    V._camera(sc, (0, 0, .8), dist=15.9, vfov=35)
    V._save(V._render(sc), out)
    log(f'game view {out}')
