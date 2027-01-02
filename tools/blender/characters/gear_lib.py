"""Helms and chests that a hero wears over his own model: docs/gear-on-body.md. Shared by penitent_gear.py and rimebinder_gear.py.

BL="node scripts/slot.mjs blender 1 --max 290 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python"
$BL tools/blender/characters/penitent_gear.py -- hauberk               # everything: model, low mesh and AO, maps, weights, GLB, gear.json
$BL tools/blender/characters/penitent_gear.py -- hauberk high look     # only these stages: high look low maps out; each one saves a .blend
$BL tools/blender/characters/penitent_gear.py -- hauberk maps:normal   # one map per job on a busy machine
$BL tools/blender/characters/penitent_gear.py -- hauberk out --draft   # GLB into artifacts/ instead of public/, gear.json stays as it is
$BL tools/blender/characters/penitent_gear.py -- sheet hauberk coif    # one or two pieces on the hero beside their icons; --clip run:.28, --draft
$BL tools/blender/characters/gear_lib.py -- cut penitent rimebinder    # the order of the triangles in the finished hero files, and gear.json

rig.blend of the hero must lie in artifacts/art/<hero>/. A piece script is a table and one function per piece:

    def hauberk(P, b):                                   # P: mg.Parts, b: Body
        P.add('mail', ob, 5200)                          # no bone: the weights are borrowed, `borrow` in the table says from where
        P.add('belt', strap, 600, bone='hips')           # rigid
    KIT = dict(hauberk=dict(fn=hauberk, slot='chest', cut='chest', borrow=dict(mail=['cuirass', 'skirt', ('sleeve_L', left_arm)])))
    if __name__ == '__main__':
        gear_lib.main('penitent', KIT)

Keys of a piece: fn, slot, cut (where the draw range of the base begins or ends), borrow {part of the piece: [parts of the base]}; and if needed
sock (True / False), tail (part, [chests it is drawn with]), glow (bake an emissive map), quality (of the pictures, instead of the one in SLOTS),
even (0.025: lay the atlas out again when more of the cloth than that is a smear, see lay_out(); for patterns, on plain cloth nobody sees it),
lift ({part: 0.8}: least light on cloth under a panel that swings away; its shadow would stay there as a black hole),
spread (4 for a chest with sleeves: steepest change of borrowed weights per metre, see blur()),
hang (parts, chains, top: weights of a heavy sheet with two faces from the chains of a cape instead of borrowed ones, see hang()),
sheet (parts, wide: borrowed weights of a sheet with two faces, smoothed through space over this many metres, see even_faces()).
"""
import collections
import json
import pathlib
import struct
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import bake as B, export as X, materials as M, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, set_attr  # noqa: E402

from penitent_lib import bake_maps, baked_mesh, split_bake  # noqa: E402

BODY = mg.ROOT / 'public/assets/characters'
OUT = mg.ROOT / 'public/assets/gear'
ICONS = mg.ROOT / 'public/assets/ui/items'
# Section 1 of the plan, in the order gear.json lists them, so that the file does not depend on what was built first.
BASES = ('greathelm', 'hood_votive', 'crown_nails', 'coif', 'sallet', 'mask_wax', 'plate_penitent', 'hauberk', 'robe_mourner', 'mantle_frost', 'cuirass_bell', 'rags_saint')
# size: pictures in the file. All maps are baked at 1024: a halved picture has cleaner edges than a small bake.
SLOTS = dict(helm=dict(tris=3600, size=512, quality=90), chest=dict(tris=11000, size=1024, quality=80))
BAKE, GLOW = 1024, 256

_legs = lambda *names: [f'{n}_{s}' for s in 'LR' for n in names]
HEROES = dict(
    penitent=dict(
        # Order of the triangles (section 2.1): a helm moves the start of the draw range to its cut, a chest moves the end.
        order=[(None, ['helm']),
               ('helm', ['halo', 'nails', 'embers', *_legs('thigh', 'cuisse', 'greave', 'boot'), 'belt', 'bells', 'swag', 'gauntlet_L', 'gauntlet_R', 'wrapchain', 'loosechain', 'sleeve_L', 'sleeve_R']),
               ('arms', ['plate_L', 'plate_R']),
               ('chest', ['cuirass', 'skirt', 'tasset_L', 'tasset_R', 'cloakL', 'cloakR', 'tabardF', 'tabardB', 'cowl', 'pauldron_L', 'pauldron_nails', 'wax', 'pauldron_R'])],
        chest_cuts=('arms', 'chest'), only_cut={},
        # What moves against the cloth throws no shadow into its picture, or the shadow stays there as a stain: the wheel turns with the head, bells and
        # chain swing on the hips, and in the light of the game they throw a shadow of their own.
        no_ao=('halo', 'nails', 'embers', 'bells', 'swag'),
        sock=dict(r=.085, z=(1.48, 1.72)), box=dict(below=1.70, x=.135, y=(-.175, .155)),
        shade=dict(ao_mul=.72, ao_floor=.45), normal=.7),
    rimebinder=dict(
        order=[(None, ['stubs', 'circlet', 'needles', 'cap']),
               ('crown', ['mask', 'hood']),
               ('head', ['arm_L', 'arm_R', 'manacle', *_legs('thigh', 'shin', 'boot'), 'belt', 'bells']),
               ('sleeves', ['sleeve_L', 'sleeve_R']),
               ('coat', ['robe', 'coat', 'icicles', 'bodice']),
               ('collar', ['votives', 'star', 'cape'])],
        chest_cuts=('sleeves', 'coat', 'collar'), only_cut=dict(coif='crown'),              # his coif is his own hood without the candles: no file
        sock=dict(r=.075, z=(1.46, 1.66)), box=dict(below=1.64, x=.12, y=(-.14, .14)),
        shade=dict(ao_mul=.70, ao_floor=.45), normal=.8),
)


def work(who, base=None):
    d = mg.ROOT / 'artifacts/art' / who
    return d / 'gear' / base if base else d


def stays(who, helm=None, chest=None):
    """Parts of the base that are still drawn with these two cuts."""
    out, on = [], helm is None
    for cut, group in HEROES[who]['order']:
        on = on or cut == helm
        if chest and cut == chest:
            break
        out += group if on else []
    return out


# --- the hero under the piece ----------------------------------------------------------------------------------------
Frame = collections.namedtuple('Frame', 'mid half depth top')            # middle (x, y, z), half width, half depth, top of the head under a helm


class Body:
    """Armature and low mesh of a hero in the open file, and what one asks them while modelling. Metres, z up, front -y, his left +x."""

    def __init__(self, who, arm, lo):
        self.who, self.arm, self.lo, self.t = who, arm, lo, R.table(arm)
        self.names = [m['name'] for m in json.loads(lo['mg_parts'])]
        self.part, self.p = get_attr(lo, 'mg_part').astype(int), co(lo)
        self._tree = {}

    def J(self, bone, f=0.0):
        return R.J(self.t, bone, f)

    def at(self, parts):
        """Vertex numbers of these parts."""
        parts = [parts] if isinstance(parts, str) else list(parts)
        assert set(parts) <= set(self.names), f'{self.who} has no part {sorted(set(parts) - set(self.names))}'
        return np.nonzero(np.isin(self.part, [self.names.index(n) for n in parts]))[0]

    def pts(self, parts):
        return self.p[self.at(parts)]

    def tree(self, parts):
        """BVHTree of these parts."""
        key = (parts,) if isinstance(parts, str) else tuple(parts)
        if key not in self._tree:
            on = np.isin(self.part, [self.names.index(n) for n in key])
            faces = [tuple(f.vertices) for f in self.lo.data.polygons if on[f.vertices[0]]]
            self._tree[key] = BVHTree.FromPolygons([Vector(q) for q in self.p], faces)
        return self._tree[key]

    def copy(self, parts, name='stand_in'):
        """These parts as an object of their own."""
        gone = np.setdiff1d(np.arange(len(self.p)), self.at(parts))
        ob = mg.util.dup(self.lo, name)
        ob.parent = None
        ob.modifiers.clear()
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.verts[int(i)] for i in gone], context='VERTS')
        bm.to_mesh(ob.data)
        bm.free()
        mg.util.set_mat(ob, bpy.data.materials.get('stand_in') or bpy.data.materials.new('stand_in'))
        ob.hide_render = False
        return ob

    def clear(self, p, parts, gap):
        """Points (..., 3) of one sheet of cloth, moved outwards until they lie `gap` (number or one per point) outside of these parts,
        or of a BVHTree of something new.
        For the `lay` of penitent_lib.drape or before S.solidify: a double sheet would be pressed flat."""
        tree, q = parts if isinstance(parts, BVHTree) else self.tree(parts), np.asarray(p, float).reshape(-1, 3).copy()
        for i, g in enumerate(np.broadcast_to(np.asarray(gap, float).ravel() if np.ndim(gap) else gap, len(q))):
            a, n, _, d = tree.find_nearest(Vector(q[i]), .25)
            if a is None:
                continue
            away = q[i] - np.array(a)
            if away @ np.array(n) < 0:                                   # inside: the way out is the one the surface points to
                q[i] = np.array(a) + np.array(n) * g
            elif d < g:
                q[i] = np.array(a) + (away / d if d > 1e-4 else np.array(n)) * g
        return q.reshape(np.shape(p))

    def frame(self):
        """The head that a helm of his closes around. The Penitent has none in his file: his measures are those of the plan (coif 0.25 wide,
        top at z 1.90, solid at the hub of the wheel up to y +0.13). The Rimebinder's are read from his hood."""
        if self.who == 'penitent':
            return Frame(np.array([0, 0, 1.76]), .125, .140, 1.90)
        p = self.pts('hood')
        q = p[(p[:, 2] > 1.68) & (p[:, 2] < 1.80) & (p[:, 1] > -.06)]    # the brim around the mask does not count
        half, back = np.percentile(np.abs(q[:, 0]), 99), np.percentile(q[:, 1], 99.5)
        front = np.percentile(self.pts('mask')[:, 1], 1)
        return Frame(np.array([0, (front + back) / 2, 1.74]), float(half), float((back - front) / 2), float(p[:, 2].max()))


def worn_tree(who, base):
    """BVHTree of a finished piece in the rest pose, for what lies on it: the cape of a coif on the hauberk. Build that one first."""
    g = X.Glb(OUT / who / f'{base}.glb')
    prim = next(iter(g.meshes()))[2]['primitives'][0]
    p = g.acc(prim['attributes']['POSITION'])[:, (0, 2, 1)] * (1, -1, 1)
    return BVHTree.FromPolygons([Vector(q) for q in p], [tuple(int(i) for i in t) for t in g.acc(prim['indices']).reshape(-1, 3)])


def worn_weights(who, base, bones):
    """(points, weights) of a finished piece, in the order of `bones`."""
    g = X.Glb(OUT / who / f'{base}.glb')
    at = next(iter(g.meshes()))[2]['primitives'][0]['attributes']
    p = g.acc(at['POSITION'])[:, (0, 2, 1)] * (1, -1, 1)
    col = np.array([bones.index(g.names[i]) if g.names[i] in bones else -1 for i in g.j['skins'][0]['joints']])[g.acc(at['JOINTS_0'])]
    W, w = np.zeros((len(p), len(bones))), np.where(col < 0, 0, g.acc(at['WEIGHTS_0']))
    for k in range(4):
        np.add.at(W, (np.arange(len(p)), np.maximum(col[:, k], 0)), w[:, k])
    return p, W


def open_body(who):
    """Armature and low mesh of a hero: from the open file if they are in it, else added to it from his rig.blend. Not rendered."""
    names = ['Rig', who]
    if not all(n in bpy.data.objects for n in names):
        with bpy.data.libraries.load(str(work(who) / 'rig.blend')) as (_, dst):
            dst.objects = list(names)
        for o in dst.objects:
            bpy.context.scene.collection.objects.link(o)
    arm, lo = (bpy.data.objects[n] for n in names)
    lo.hide_render = arm.hide_render = True
    bpy.context.view_layer.update()
    return Body(who, arm, lo)


# --- weights ---------------------------------------------------------------------------------------------------------
def weights(ob, bones):
    W = np.zeros((len(ob.data.vertices), len(bones)))
    col = {g.index: bones.index(g.name) for g in ob.vertex_groups if g.name in bones}
    for i, v in enumerate(ob.data.vertices):
        for g in v.groups:
            if g.group in col:
                W[i, col[g.group]] = g.weight
    return W


def blur(ob, W, on, rounds, most=0):
    """Smooth weights over the vertices `on`, half of the neighbours a round. A neighbour counts by 1 / distance: mg.util.smooth_field counts all
    alike, and after a decimation, with edges from 0.004 to 0.1 m, the whole change of weight then falls on the shortest edges, which tear.

    most: smooth only where the weights change by more than this share per metre, until they do not or the rounds are over. That is for a closed
    armpit, chest on one side and upper arm on the other: more rounds everywhere would take the hem off the thighs. Stretch of a closed tunic,
    99th percentile of the worst pose: 2.9 without, 2.6 at 4 if the torso is at most 0.185 wide at the armpit; 3.9 and 2.9 if it is 0.225."""
    e = mg.util.edges(ob)
    e = e[on[e].all(1)]
    i, j = e.T
    p, n, W = co(ob), len(W), W.copy()
    far = np.maximum(np.linalg.norm(p[i] - p[j], axis=1), .002)
    near = 1 / far
    total = np.bincount(i, near, n) + np.bincount(j, near, n)
    for _ in range(rounds):
        at = np.nonzero(total)[0]
        if most:
            at = np.unique(e[np.abs(W[i] - W[j]).sum(1) / 2 / np.maximum(far, .012) > most])
            if not len(at):
                break
        mean = np.stack([np.bincount(i, W[j, b] * near, n) + np.bincount(j, W[i, b] * near, n) for b in range(W.shape[1])], 1)
        W[at] = (W[at] + mean[at] / total[at, None]) / 2
    return W


def hang(body, p, chains, top, root='chest'):
    """Weights of a heavy sheet that hangs from chains of bones, asked of the place alone: the share of two neighbouring chains and of two neighbouring
    links, so never more than 4 bones and no step anywhere.

    Borrowed weights are no good here. The outer face and the lining each take them from other vertices, and where the halves of a cape meet those
    differ: in a strike the outer face sank behind the lining, dark streaks along every fold, up to 1100 pixels of the Penitent's mantle. Smoothing them
    mixes more than 4 bones, and the cut to the best 4 tears the faces apart again.

    chains: [(name of the links with {} for their number, count), ...] from his right to his left. top: (below it nothing, above it all) goes with root."""
    bones = list(body.t)
    W, z = np.zeros((len(p), len(bones))), p[:, 2]
    ends = [[np.array(body.J(c.format(k + 1), e)) for k in range(n) for e in (0, 1)] for c, n in chains]
    x = np.array([np.interp(-z, [-q[2] for q in e], [q[0] for q in e]) for e in ends])       # where every chain is at the height of each point
    fix = mg.util.smoothstep(*top, z)
    for a in range(len(chains)):
        left = np.clip((p[:, 0] - x[a - 1]) / (x[a] - x[a - 1]), 0, 1) if a else np.ones(len(p))
        right = np.clip((x[a + 1] - p[:, 0]) / (x[a + 1] - x[a]), 0, 1) if a + 1 < len(chains) else np.ones(len(p))
        name, n = chains[a]
        mid = np.array([min(top[0], (ends[a][2 * k][2] + ends[a][2 * k + 1][2]) / 2) for k in range(n)])
        at = np.interp(-z, -mid, np.arange(n))
        for k in range(n):
            W[:, bones.index(name.format(k + 1))] += (1 - fix) * np.minimum(left, right) * np.clip(1 - np.abs(at - k), 0, 1)
    W[:, bones.index(root)] += fix
    return W


def even_faces(p, W, wide):
    """Weights of a sheet with a thickness, smoothed through space and not along the cloth: what lies a finger apart moves alike, whichever face it is on.

    blur() goes around by the hem, so the outer face and the lining keep what each of them borrowed, and where those differ the lining comes out in front:
    a jagged patch above the hem of the Rimebinder's mantle while he runs with his hips turned. It keeps the sway of the coat below, which hang() does not.
    Pixels of that fault, mean of all views of the run and the worst one: 43 and 216 without, 6 and 23 at 0.05 m. More than 0.07 is worse again: then more
    than 4 bones want a say, and the cut to the best 4 tears the faces apart. On the two halves of the Penitent's mantle it did so at every width."""
    d = np.exp(-((p[:, None] - p[None]) ** 2).sum(-1) / (2 * wide * wide))
    return d @ W / d.sum(1, keepdims=True)


def borrow(lo, body, parts, smooth=4, most=0, hung=None, sheet=None):
    """Weights of new cloth (2.3): every vertex takes them from the 6 nearest vertices of named parts of the base, 1 / (d + 0.02); then they are
    smoothed over the cloth, or it jumps where one source ends and the next begins; the best 4 are kept.

    parts: {part of the piece: [parts of the base]}. A tuple (part or [parts], fn) instead of a name counts with the share fn(points) -> 0..1,
    e.g. the mantle: [('bodice', up), ('coat', down)]. 'gear:hauberk' is no part of the base but that finished piece, for what lies on it: with the
    same sources and other shares the lower one comes through. All bones() of the armature must exist as vertex groups already (bind_piece)."""
    bones = list(body.t)
    base, mine, p = weights(body.lo, bones), [m['name'] for m in json.loads(lo['mg_parts'])], co(lo)
    of = get_attr(lo, 'mg_part').astype(int)
    W, new = weights(lo, bones), np.zeros(len(p), bool)
    for name, src in parts.items():
        idx = np.nonzero(of == mine.index(name))[0]
        plain = [s for s in src if isinstance(s, str)]
        groups = [([s] if isinstance(s, str) else s, fn) for s, fn in (s for s in src if not isinstance(s, str))] + ([(plain, None)] if plain else [])
        got, total = np.zeros((len(idx), len(bones))), np.zeros(len(idx))
        for names, fn in groups:
            if names[0].startswith('gear:'):
                at, his = worn_weights(body.who, names[0][5:], bones)
            else:
                at, his = body.pts(names), base[body.at(names)]
            kd = KDTree(len(at))
            for i, q in enumerate(at):
                kd.insert(q, i)
            kd.balance()
            share = np.ones(len(idx)) if fn is None else np.asarray(fn(p[idx]), float) * np.ones(len(idx))
            for k in np.nonzero(share > 1e-3)[0]:
                near = [(i, 1 / (d + .02)) for _, i, d in kd.find_n(p[idx[k]], 6)]
                s = sum(w for _, w in near)
                for i, w in near:
                    got[k] += his[i] * (w / s * share[k])
            total += share
        if (total <= 1e-3).any():
            raise ValueError(f'{name}: {int((total <= 1e-3).sum())} vertices get no weight from any source')
        W[idx] = got / total[:, None]
        new[idx] = True
    W = blur(lo, W, new, smooth)
    if most:
        W = blur(lo, W, new, 200, most)
    if hung:
        idx = np.nonzero(np.isin(of, [mine.index(n) for n in hung['parts']]))[0]
        W[idx] = hang(body, p[idx], hung['chains'], hung['top'])
    if sheet:
        idx = np.nonzero(np.isin(of, [mine.index(n) for n in sheet['parts']]))[0]
        W[idx] = even_faces(p[idx], W[idx], sheet['wide'])
    put_weights(lo, W, np.nonzero(new)[0], bones)
    return W


def put_weights(lo, W, idx, bones, most=4):
    W = W[idx]
    cut = np.sort(W, 1)[:, -most][:, None]
    W = np.where((W < cut) | (W < .02), 0, W)
    W /= W.sum(1, keepdims=True)
    for j, b in enumerate(bones):
        g = lo.vertex_groups[b]
        g.remove([int(i) for i in idx])
        for k in np.nonzero(W[:, j])[0]:
            g.add([int(idx[k])], float(W[k, j]), 'REPLACE')


def bind_piece(lo, body, parts, most=0, hung=None, sheet=None):
    """Skin a baked piece: parts with a bone in Parts.add as mg.rig.bind does it, all others with borrowed weights."""
    meta = {m['name']: m['bone'] for m in json.loads(lo['mg_parts'])}
    free = [n for n, b in meta.items() if b is None]
    if set(free) != set(parts):
        raise ValueError(f'borrow must name the parts without a bone: {sorted(free)}, not {sorted(parts)}')
    R.bind(lo, body.arm, rules={n: 'root' for n in free})
    if free:
        borrow(lo, body, parts, most=most, hung=hung, sheet=sheet)
    return lo


# --- the neck --------------------------------------------------------------------------------------------------------
def sock(who, P, b):
    """The closed black tube in the neck: when a helm rises from its collar one sees cloth, never the inside of the helm (2.2)."""
    k = HEROES[who]['sock']
    z = np.linspace(*k['z'], 5)
    q = np.array([b.J('chest', 1), b.J('neck', 1), b.J('head', 1)])      # follows the lean of the neck
    y = np.interp(z, q[:, 2], q[:, 1])
    mat = M.wool('sock', base='#0d0b0b', dark='#070606', light='#151212', edge_amount=0, grime_amount=0, streaks=0, tint_amount=0)
    a = np.arange(14) * 2 * np.pi / 14
    ob = S.tube('sock', np.column_stack([0 * z, y, z]), k['r'] * np.interp(z, [z[0], z[1], z[-2], z[-1]], [.86, 1, 1, .86]), sub=8, section=np.column_stack([np.cos(a), np.sin(a)]), mat=mat)   # flat ends: round ones would add 0.07
    P.add('sock', K.finish(ob), 400, bone=['chest', 'neck', 'head'], power=4, smooth=1, texel=.35)
    return ob


# --- the atlas --------------------------------------------------------------------------------------------------------
def smeared(lo, ao, least=.4):
    """(share of the cloth one sees that gets less than `least` of the usual pixels per metre in its worse direction, coverage of the atlas)"""
    me = lo.data
    vi, uv = np.empty(len(me.loops), int), np.empty(len(me.loops) * 2, np.float32)
    me.loops.foreach_get('vertex_index', vi)
    me.uv_layers[0].uv.foreach_get('vector', uv)
    p, uv = co(lo)[vi].reshape(-1, 3, 3), uv.reshape(-1, 3, 2).astype(float)
    a, b = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
    x = np.linalg.norm(a, axis=1) + 1e-9                                 # the triangle laid flat: (0, 0), (x, 0), (y, z)
    y = (a * b).sum(1) / x
    z = np.linalg.norm(np.cross(a, b), axis=1) / x + 1e-9
    u, v = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    thin = np.linalg.svd(np.stack([u / x[:, None], (v - u * (y / x)[:, None]) / z[:, None]], -1), compute_uv=False)[:, 1]
    w = x * z / 2 * np.clip(ao[vi].reshape(-1, 3).mean(1) * 2, 0, 1)
    o = np.argsort(thin)
    usual = thin[o][np.searchsorted(np.cumsum(w[o]), w.sum() / 2)]
    return float(w[thin < least * usual].sum() / w.sum()), float(np.abs(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]).sum() / 2)


def lay_out(P, lo, hi, most, want=.5, gap=4):
    """split_bake() lays the atlas out once, with large charts. Now and then one of them, around the back of a sleeve, folds over and falls back to a
    flat projection: the mail there is a smear. It hangs on single triangles, so any change of the cloth can bring it. Then other charts are tried,
    until less than `most` of the cloth is smeared and `want` of the atlas is used; if none are good enough, the best.
    gap: pixels between the charts, at the size of the bake."""
    ao = get_attr(hi, 'mg_ao')
    ao = ao.reshape(len(ao), -1)[:, 0]                                   # a colour from the bake, one number after `lift`
    kd = KDTree(len(ao))
    for i, q in enumerate(co(hi)):
        kd.insert(q, i)
    kd.balance()
    ao = np.array([np.mean([ao[j] for _, j, _ in kd.find_n(q, 3)]) for q in co(lo)])
    good = lambda g: g[0] <= most and g[1] >= want
    lay = lambda cone: B._atlas(lo, [p['texel'] for p in P], gap / BAKE, cone, 'charts', ao)
    if gap != 4:
        lay(72)
    got, now = {72: smeared(lo, ao)}, 72
    if got[72][0] <= most:
        return
    for now in (66, 60, 54, 48, 42):
        lay(now)
        got[now] = smeared(lo, ao)
        if good(got[now]):
            break
    else:
        now = max(got, key=lambda c: got[c][1] * (1 - 5 * got[c][0]))
        lay(now)
    mg.log('atlas laid out again:', ', '.join(f'{c} degrees {s:.1%} smeared {k:.0%} used' for c, (s, k) in got.items()), '->', now)


# --- pictures and files ----------------------------------------------------------------------------------------------
def shrink(src, dst, size):
    """Halve a picture until it has `size` pixels; normals are made unit vectors again."""
    im = bpy.data.images.load(str(src), check_existing=False)
    im.colorspace_settings.name = 'Non-Color'                            # the bytes as they are
    n = im.size[0]
    a = np.empty(n * n * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    a = a.reshape(n, n, 4).astype(float)
    while n > size:
        a, n = (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) / 4, n // 2
    if src.stem.endswith('_normal'):
        v = a[..., :3] * 2 - 1
        a[..., :3] = v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-6) * .5 + .5
    out = bpy.data.images.new(dst.stem, n, n, alpha=False)
    out.colorspace_settings.name = 'Non-Color'
    out.pixels.foreach_set(a.astype(np.float32).ravel())
    out.filepath_raw, out.file_format = str(dst), 'PNG'
    dst.parent.mkdir(parents=True, exist_ok=True)
    out.save()
    bpy.data.images.remove(out)


def webp_size(b):
    """Width and height of a WebP picture."""
    kind = b[12:16]
    if kind == b'VP8 ':
        w, h = struct.unpack('<HH', b[26:30])
        return w & 0x3fff, h & 0x3fff
    if kind == b'VP8L':
        n = struct.unpack('<I', b[21:25])[0]
        return (n & 0x3fff) + 1, (n >> 14 & 0x3fff) + 1
    return int.from_bytes(b[24:27], 'little') + 1, int.from_bytes(b[27:30], 'little') + 1


def export_piece(who, base, kit, lo, body, draft=False):
    """GLB of one piece: one skinned mesh `gear-<hero>-<base>`, one material, the whole skeleton, no clips, no sockets; tail last, packed, checked."""
    slot, name = SLOTS[kit['slot']], f'gear-{who}-{base}'
    lo.name = lo.data.name = lo.data.materials[0].name = name
    for n in lo.data.materials[0].node_tree.nodes:
        if n.type == 'NORMAL_MAP':
            n.inputs['Strength'].default_value = HEROES[who]['normal']
    path = (work(who, base) if draft else OUT / who) / f'{base}.glb'
    path.parent.mkdir(parents=True, exist_ok=True)
    X.character(body.arm, lo, path, quality=kit.get('quality', slot['quality']))
    tail, own = kit.get('tail'), [m['name'] for m in json.loads(lo['mg_parts'])]
    entry = dict(slot=kit['slot'], cut=kit['cut'], triangles=mg.util.tri_count(lo))
    if tail:                                                             # last in the index, so that the game can leave it out
        _, cuts = X.cut_order(path, lo, [(None, [n for n in own if n != tail[0]]), ('tail', [tail[0]])])
        entry['tail'] = dict(triangles=entry['triangles'] - cuts['tail'], **{'with': list(tail[1])})
    X.pack(path)
    check_piece(who, base, path, entry)
    if not draft:
        write_gear(who, pieces={base: entry})
    return path, entry


def check_piece(who, base, path, entry):
    """Everything about a finished piece that a machine can see. Raises with the whole list."""
    g, h, bad = X.Glb(path), X.Glb(BODY / who / f'{who}.glb'), []
    slot, name = SLOTS[entry['slot']], f'gear-{who}-{base}'
    meshes = list(g.meshes())
    if [n.get('name') for _, n, _ in meshes] != [name] or 'skin' not in meshes[0][1] or len(meshes[0][2]['primitives']) != 1 or len(g.j['materials']) != 1:
        raise AssertionError(f'{path}: expected one skinned mesh {name} with one material')
    prim = meshes[0][2]['primitives'][0]
    joints = lambda f: dict(zip([f.names[i] for i in f.j['skins'][0]['joints']], f.acc(f.j['skins'][0]['inverseBindMatrices'])))
    mine, his = joints(g), joints(h)
    if list(mine) != list(his):
        bad.append(f'joints differ from {who}.glb: missing {sorted(set(his) - set(mine))}, extra {sorted(set(mine) - set(his))}, or another order')
    else:
        off = max(float(np.abs(mine[k] - his[k]).max()) for k in his)
        if off > 1e-4:
            bad.append(f'inverse bind matrices differ by {off:.1e}')
    kind = {k: (g.j['accessors'][i]['componentType'], bool(g.j['accessors'][i].get('normalized'))) for k, i in {**prim['attributes'], 'index': prim['indices']}.items()}
    want = dict(POSITION=(5126, False), NORMAL=(5126, False), TEXCOORD_0=(5123, True), JOINTS_0=(5121, False), WEIGHTS_0=(5121, True), index=(5123, False))
    if kind != want:
        bad.append(f'attributes {kind}')
    if g.j.get('animations') or any(n.startswith('Socket') for n in g.names):
        bad.append('clips or sockets inside')
    pics = {}
    for im in g.j['images']:
        v = g.j['bufferViews'][im['bufferView']]
        pics[im['name'].rsplit('_', 1)[1]] = (*webp_size(g.bin[v['byteOffset']:v['byteOffset'] + 40]), v['byteLength'])
    if {k: v[:2] for k, v in pics.items()} != {k: (GLOW if k == 'emissive' else slot['size'],) * 2 for k in ('color', 'orm', 'normal', *(['emissive'] if 'emissive' in pics else []))}:
        bad.append(f'pictures {pics}')
    tri = g.acc(prim['indices']).reshape(-1, 3)
    if len(tri) != entry['triangles'] or len(tri) > slot['tris']:
        bad.append(f"{len(tri)} triangles, table {entry['triangles']}, limit {slot['tris']}")
    p, uv = g.acc(prim['attributes']['POSITION'])[:, (0, 2, 1)] * (1, -1, 1), g.acc(prim['attributes']['TEXCOORD_0'])
    if entry['slot'] == 'helm':                                          # turned by 74 degrees in the collar: only the box of 2.2 fits all of them
        box, main = HEROES[who]['box'], np.unique(tri[:len(tri) - entry.get('tail', {}).get('triangles', 0)])
        q = p[main][p[main][:, 2] < box['below']]
        if len(q) and (np.abs(q[:, 0]).max() > box['x'] + 1e-3 or q[:, 1].min() < box['y'][0] - 1e-3 or q[:, 1].max() > box['y'][1] + 1e-3):
            bad.append(f"below z {box['below']} the helm reaches x {np.abs(q[:, 0]).max():.3f}, y {q[:, 1].min():.3f} to {q[:, 1].max():.3f}; allowed {box['x']}, {box['y']}")
    a, b, c = (p[tri[:, i]] for i in range(3))
    ua, ub, uc = (uv[tri[:, i]] for i in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2
    part = np.abs((ub - ua)[:, 0] * (uc - ua)[:, 1] - (ub - ua)[:, 1] * (uc - ua)[:, 0]).sum() / 2
    mg.log(f'{name}: {len(tri)} triangles, {len(p)} vertices, {area:.2f} m2, {np.sqrt(part / area) * slot["size"]:.0f} px per metre, x {p[:, 0].min():.3f} {p[:, 0].max():.3f}, '
           f'y {p[:, 1].min():.3f} {p[:, 1].max():.3f}, z {p[:, 2].min():.3f} {p[:, 2].max():.3f}, pictures {pics}, {path.stat().st_size} bytes')
    if bad:
        raise AssertionError(f'{path}:\n  ' + '\n  '.join(bad))


def write_gear(who, parts=None, cuts=None, pieces=None):
    """public/assets/gear/<hero>/gear.json (3.1): what is not given stays as it is in the file."""
    f = OUT / who / 'gear.json'
    d = json.loads(f.read_text()) if f.exists() else dict(parts=None, cuts=None, pieces={})
    parts, cuts = parts or d['parts'], cuts or d['cuts']
    if not parts:
        raise ValueError(f'{f} has no parts yet: run gear_lib.py -- cut {who}')
    known = {**d['pieces'], **{b: dict(slot='helm', cut=c, triangles=0) for b, c in HEROES[who]['only_cut'].items()}, **(pieces or {})}
    line = json.dumps
    out = [f'{{ "version": 1, "hero": {line(who)}, "triangles": {sum(n for _, n in parts)},', f'  "parts": {line(parts)},', f'  "cuts": {line(cuts)},']
    rows = [f'    {line(b)}: {line(known[b])}' for b in BASES if b in known]
    out += ['  "pieces": {' + ('\n' + ',\n'.join(rows) + ' }' if rows else '}') + ' }']
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text('\n'.join(out) + '\n')
    json.loads(f.read_text())
    mg.log(f'wrote {f}: {len(parts)} parts, {len(rows)} pieces')


def cut_base(who, glb, lo):
    """Called at the end of anim() of both heroes: triangles in the order of 2.1, gear.json beside it."""
    write_gear(who, *X.cut_order(glb, lo, HEROES[who]['order']))


# --- pictures to judge by --------------------------------------------------------------------------------------------
def _hero(who, helm=None, chest=None):
    """The finished hero file with the parts between two cuts, as (armature, mesh)."""
    old = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(BODY / who / f'{who}.glb'))
    new = [o for o in bpy.data.objects if o not in old]
    arm, me = next(o for o in new if o.type == 'ARMATURE'), next(o for o in new if o.type == 'MESH' and o.find_armature())
    cuts = json.loads((OUT / who / 'gear.json').read_text())['cuts']
    _only(me, cuts[helm] if helm else 0, cuts[chest] if chest else 1 << 30)
    for tr in arm.animation_data.nla_tracks:
        tr.mute = True
    return arm, me


def _only(ob, first, last):
    """Keep the triangles first..last of an imported mesh: what a draw range shows."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not first <= f.index < last], context='FACES')
    bm.to_mesh(ob.data)
    bm.free()


def _worn(who, base, arm, entry, chest, draft):
    """A finished piece on the armature of _hero."""
    old = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str((work(who, base) if draft else OUT / who) / f'{base}.glb'))
    new = [o for o in bpy.data.objects if o not in old]
    ob = next(o for o in new if o.type == 'MESH' and o.find_armature())
    if entry.get('tail') and chest not in entry['tail']['with']:
        _only(ob, 0, entry['triangles'] - entry['tail']['triangles'])
    next(m for m in ob.modifiers if m.type == 'ARMATURE').object = arm
    ob.parent = arm
    return ob


def _icon(base, h):
    """The picture of the bag, enlarged with hard pixels, h rows high."""
    f = ICONS / f'{base}.webp'
    im = bpy.data.images.load(str(f))
    n = im.size[0]
    a = np.empty(n * im.size[1] * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    a = a.reshape(-1, n, 4)[::-1]
    k = h // len(a)
    a = a.repeat(k, 0).repeat(k, 1)
    out = np.full((h, n * k, 4), (.05, .05, .05, 1), np.float32)
    top = (h - len(a)) // 2
    out[top:top + len(a)] = a[..., :3].dot(np.eye(3, 4)) + (0, 0, 0, 1)
    return out


def picture(bases, snap, out, middle=1.0, high=2.35):
    """Icon beside the hero at 35 and 215 degrees; below in real pixels of a 1080p screen, enlarged twice: four sides at 108 px per metre
    (normal framing) and at 72 (boss)."""
    h, rows = 640, []
    icons = [_icon(b, h) for b in bases]
    width = 1920 - sum(i.shape[1] for i in icons)
    sc = V._scene('big', width, h, 20)
    V._rig_lights(sc)
    V._ground(sc)
    step = high * width / h / 2
    for i, yaw in enumerate((35, 215)):
        V._put(sc, snap, (i - .5) * step, yaw)
    V._camera(sc, (0, 0, middle), ortho=high)
    rows.append(np.concatenate(icons + [V._render(sc)], 1))
    for k, h in ((108, 250), (72, 170)):
        sc = V._scene(f'real{k}', 960, h, 16)
        V._rig_lights(sc)
        V._ground(sc)
        for i, yaw in enumerate((35, 125, 215, 305)):
            V._put(sc, snap, (i - 1.5) * 240 / k, yaw)
        V._camera(sc, (0, 0, .95), ortho=h / k)
        rows.append(V._render(sc).repeat(2, 0).repeat(2, 1))
    V._save(np.concatenate(rows, 0), out)
    mg.log(f'picture {out}')


def sheet(who, kit, bases, draft=False, clip='idle:0'):
    """Finished pieces on the finished hero."""
    S.reset()
    entries = {}
    for b in bases:
        k = kit[b]
        entries[b] = json.loads((work(who, b) / 'entry.json').read_text()) if draft else json.loads((OUT / who / 'gear.json').read_text())['pieces'][b]
    slot = {k['slot']: b for b, k in ((b, kit[b]) for b in bases)}
    cut = lambda s: entries[slot[s]]['cut'] if s in slot else None
    arm, me = _hero(who, cut('helm'), cut('chest'))
    worn = [me] + [_worn(who, b, arm, entries[b], slot.get('chest'), draft) for b in bases if entries[b]['triangles']]
    name, _, at = clip.partition(':')
    V._pose(arm, name, float(at or 0))
    tag = '' if clip == 'idle:0' else '-' + clip.replace(':', '-')
    picture(bases, V._snap(worn), work(who) / 'gear' / f"sheet-{'+'.join(bases)}{tag}.png")


def settle(ob):
    """Faces in one fixed order. Blender's sphere comes with another order in every process, the decimation then takes other edges, and the same
    script would write another file each time."""
    me = ob.data
    keep = {a.name: get_attr(ob, a.name) for a in me.attributes if a.domain == 'POINT' and not a.is_internal and a.name != 'position'}
    faces = []
    for f in me.polygons:
        v = list(f.vertices)
        k = v.index(min(v))
        faces.append((v[k:] + v[:k], f.material_index, f.use_smooth))
    faces.sort(key=lambda f: f[0])
    p = co(ob)
    me.clear_geometry()
    me.from_pydata(p.tolist(), [], [f[0] for f in faces])
    me.polygons.foreach_set('material_index', [f[1] for f in faces])
    me.polygons.foreach_set('use_smooth', [f[2] for f in faces])
    for n, a in keep.items():
        set_attr(ob, n, a)
    me.update()


# --- stages ----------------------------------------------------------------------------------------------------------
STAGES = ('high', 'look', 'low', 'maps', 'out')


def build(who, base, kit, stages=(), draft=False):
    k, d, name = kit[base], work(who, base), f'gear-{who}-{base}'
    d.mkdir(parents=True, exist_ok=True)
    f = {s: d / f'{s}.blend' for s in STAGES}
    now = None
    for st in stages or [s for s in STAGES if s != 'look']:
        st, _, only = st.partition(':')
        assert st in STAGES, f'unknown stage {st}'
        mg.log('stage', base, st)
        if st == 'high':
            S.reset()
            b, P = open_body(who), mg.Parts()
            k['fn'](P, b)
            if k.get('sock', who == 'penitent' and k['slot'] == 'chest'):
                sock(who, P, b)
            for p in P:
                settle(p['high'])
                if 'mg_edge' not in p['high'].data.attributes:
                    K.finish(p['high'])
            P.tag()
            mg.log('high', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] for p in P), 'limit', SLOTS[k['slot']]['tris'])
            now = _save(f['high'])
            continue
        src = dict(look='high', low='high', maps='low', out='low')[st]
        if now != src:
            bpy.ops.wm.open_mainfile(filepath=str(f[src]))
        b = open_body(who)
        if st == 'look':                                                 # the high mesh on the standing hero, before anything is baked
            hi = [p['high'] for p in mg.Parts.load()]
            for o in hi:
                set_attr(o, 'mg_pos', co(o))
                set_attr(o, 'mg_ao', np.ones(len(o.data.vertices)))
            chest = kit.get(k['tail'][1][0]) if k.get('tail') else None      # a tail lies on the chest it is drawn with, not on today's
            arm, me = _hero(who, *((k['cut'], chest and chest['cut']) if k['slot'] == 'helm' else (None, k['cut'])))
            arm.data.pose_position = 'REST'                              # the piece has no weights yet
            bpy.context.view_layer.update()
            picture([base], V._snap([me] + hi), d / 'look.png')
            now = None
        elif st == 'low':
            P = mg.Parts.load()
            # AO with everything that stands around the piece whatever else is worn; the cloth it replaces is gone (6.2).
            near = stays(who, k['cut'], HEROES[who]['chest_cuts'][0]) if k['slot'] == 'helm' else stays(who, None, k['cut'])
            b.copy([n for n in near if n not in HEROES[who].get('no_ao', ())])
            if k['slot'] == 'helm' and not k.get('sock'):
                neck = mg.Parts()
                sock(who, neck, b)
            split_bake(P, name, d, BAKE)
            if k.get('lift'):
                hi = bpy.data.objects[name + '_high']
                part, ao = get_attr(hi, 'mg_part').ravel().astype(int), get_attr(hi, 'mg_ao')[:, 0]
                least = np.array([k['lift'].get(p['name'], 0) for p in P])
                set_attr(hi, 'mg_ao', np.maximum(ao, least[part]))
            if k.get('even') or k.get('glow'):
                # The emissive map has a quarter of the pixels. With the usual gap a flame lies one pixel from the cloth, and its light runs along the seams.
                lay_out(P, bpy.data.objects[name], bpy.data.objects[name + '_high'], k.get('even', 1), gap=12 if k.get('glow') else 4)
            for o in [o for o in bpy.data.objects if o.name.startswith('stand_in') or o.name == 'sock']:
                mg.util.remove(o)
            n = mg.util.tri_count(bpy.data.objects[name])
            assert n <= SLOTS[k['slot']]['tris'], f'{n} triangles, limit {SLOTS[k["slot"]]["tris"]}'
            now = _save(f['low'])
        elif st == 'maps':
            maps = only.split(',') if only else ['color', 'orm', 'normal'] + (['emissive'] if k.get('glow') else [])
            bake_maps(name, d, BAKE, maps, **HEROES[who]['shade'])
            now = None
        else:
            for w in ('color', 'orm', 'normal') + (('emissive',) if k.get('glow') else ()):
                shrink(d / f'{name}_{w}.png', d / 'out' / f'{name}_{w}.png', GLOW if w == 'emissive' else SLOTS[k['slot']]['size'])
            lo = baked_mesh(name, d / 'out')
            bind_piece(lo, b, k.get('borrow', {}), k.get('spread', 0), k.get('hang'), k.get('sheet'))
            _, entry = export_piece(who, base, k, lo, b, draft)
            (d / 'entry.json').write_text(json.dumps(entry) + '\n')
            now = None


def _save(f):
    bpy.ops.wm.save_as_mainfile(filepath=str(f), compress=False)
    return f.stem


def main(who, kit):
    bpy.context.preferences.filepaths.save_version = 0
    a = mg.util.args()
    draft, clip = '--draft' in a, 'idle:0'
    if '--clip' in a:
        i = a.index('--clip')
        clip = a[i + 1]
        del a[i:i + 2]
    a = [x for x in a if x != '--draft']
    assert a, f'name a piece after --: {", ".join(kit)}, or: sheet <piece> [<piece>]'
    if a[0] == 'sheet':
        sheet(who, kit, a[1:], draft, clip)
    else:
        build(who, a[0], kit, a[1:], draft)


if __name__ == '__main__':
    todo, *heroes = mg.util.args()
    assert todo == 'cut', 'gear_lib.py -- cut penitent rimebinder'
    for hero in heroes or HEROES:                                        # the finished hero files as they are; anim() of the hero does the same after an export
        S.reset()
        cut_base(hero, BODY / hero / f'{hero}.glb', open_body(hero).lo)
