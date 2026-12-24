"""Armature from a bone table, weights, sockets. A table is {bone: dict(parent, head, tail, deform, chain)}; figure faces -Y, left = +X."""
import json
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector

from .util import co, edges, get_attr, log, select, smooth_field, unit

SIDES = ('_L', '_R')


def humanoid(height=1.9, arm_angle=40, shoulder=0.105, hip=0.052, arm_len=1.0, leg_len=1.0, hunch=0.0, head=1.0):
    """Bone table of a humanoid. height = top of the head standing straight.

    arm_angle: degrees below horizontal in the rest pose (0 = T pose); shoulder / hip: half widths as a share of the height;
    arm_len 1.25 = long ape arms; hunch: degrees of forward curl spread over spine, chest and neck (a rest-pose hunch).
    """
    h = height
    t = {}

    def b(name, parent, a, z, deform=True):
        t[name] = dict(parent=parent, head=tuple(float(x) for x in a), tail=tuple(float(x) for x in z), deform=deform, chain=None)
    b('root', None, (0, 0, 0), (0, 0, 0.12 * h))
    k = leg_len
    hz = 0.045 * h + 0.475 * h * k
    s = h - 0.52 * h                                           # torso and head stay the same size when the legs change
    z = lambda f: hz + f * s
    b('hips', 'root', (0, 0.01 * h, hz), (0, 0.008 * h, z(.16)))
    b('spine', 'hips', (0, 0.008 * h, z(.16)), (0, 0.004 * h, z(.36)))
    b('chest', 'spine', (0, 0.004 * h, z(.36)), (0, 0.012 * h, z(.655)))
    b('neck', 'chest', (0, 0.012 * h, z(.655)), (0, -0.004 * h, z(.76)))
    b('head', 'neck', (0, -0.004 * h, z(.76)), (0, -0.004 * h, z(.76 + .24 * head)))
    a = math.radians(arm_angle)
    d = np.array([math.cos(a), 0, -math.sin(a)])
    for sfx, m in (('_L', 1), ('_R', -1)):
        M = np.array([m, 1, 1])
        sh = np.array([shoulder * h, 0.012 * h, z(.62)])
        b('clavicle' + sfx, 'chest', np.array([0.018 * h, 0.0, z(.60)]) * M, sh * M)
        el = sh + d * 0.158 * h * arm_len + (0, 0.008 * h, 0)
        wr = el + d * 0.142 * h * arm_len + (0, -0.014 * h, 0)
        b('upperarm' + sfx, 'clavicle' + sfx, sh * M, el * M)
        b('forearm' + sfx, 'upperarm' + sfx, el * M, wr * M)
        b('hand' + sfx, 'forearm' + sfx, wr * M, (wr + d * 0.085 * h) * M)
        hj, kn, an = np.array([hip * h, 0.008 * h, hz - 0.005 * h]), np.array([hip * h * 1.12, -0.008 * h, 0.045 * h + 0.235 * h * k]), np.array([hip * h * 1.15, 0.018 * h, 0.045 * h])
        b('thigh' + sfx, 'hips', hj * M, kn * M)
        b('shin' + sfx, 'thigh' + sfx, kn * M, an * M)
        ba = np.array([hip * h * 1.25, -0.062 * h, 0.014 * h])
        b('foot' + sfx, 'shin' + sfx, an * M, ba * M)
        b('toe' + sfx, 'foot' + sfx, ba * M, (ba + (0.002 * h, -0.04 * h, -0.002 * h)) * M)
    if hunch:
        for bone, share in (('spine', .35), ('chest', .4), ('neck', .25)):
            rotate(t, bone, hunch * share)
        rotate(t, 'head', -hunch * 0.75)
        for sfx in SIDES:                                           # arms keep hanging straight down
            rotate(t, 'upperarm' + sfx, -hunch * 0.75)
    return t


def children(t, bone):
    out = [bone]
    for b in t:
        if t[b]['parent'] in out and b not in out:
            out.append(b)
    return out


def rotate(t, bone, pitch=0.0, yaw=0.0, roll=0.0):
    """Turn a bone and everything below it in the rest pose. pitch > 0 leans an upright bone forward."""
    R = Matrix.Rotation(math.radians(pitch), 3, 'X') @ Matrix.Rotation(math.radians(yaw), 3, 'Z') @ Matrix.Rotation(math.radians(roll), 3, 'Y')
    p = Vector(t[bone]['head'])
    for c in children(t, bone):
        for k in ('head', 'tail'):
            t[c][k] = tuple(R @ (Vector(t[c][k]) - p) + p)


def add_chain(t, name, parent, points):
    """Secondary chain (cape, robe panel, hanging chain, hair). Bones name_1..n along points (n + 1 points). Simulated by Clip springs."""
    prev = parent
    for i in range(len(points) - 1):
        t[f'{name}_{i + 1}'] = dict(parent=prev, head=tuple(map(float, points[i])), tail=tuple(map(float, points[i + 1])), deform=True, chain=name)
        prev = f'{name}_{i + 1}'
    return [f'{name}_{i + 1}' for i in range(len(points) - 1)]


def add_bone(t, name, parent, head, tail):
    t[name] = dict(parent=parent, head=tuple(map(float, head)), tail=tuple(map(float, tail)), deform=True, chain=None)


def J(t, name, f=0.0):
    """Point on a bone as numpy array: f = 0 head, 1 tail. Model the mesh around these points."""
    a, b = np.array(t[name]['head']), np.array(t[name]['tail'])
    return a + (b - a) * f


def build(t, name='Rig'):
    """Create the armature object at the origin."""
    arm = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, arm)
    bpy.context.scene.collection.objects.link(ob)
    select(ob)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = {}
    for n, d in t.items():
        e = eb[n] = arm.edit_bones.new(n)
        e.head, e.tail, e.use_deform = d['head'], d['tail'], d.get('deform', True)
        e.align_roll(Vector((0, -1, 0)) if abs(Vector(d['tail'])[1] - d['head'][1]) < (Vector(d['tail']) - Vector(d['head'])).length * 0.8 else Vector((0, 0, 1)))
    for n, d in t.items():
        if d['parent']:
            eb[n].parent = eb[d['parent']]
            eb[n].use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in ob.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    ob['mg_table'] = json.dumps(t)
    return ob


def table(arm):
    return json.loads(arm['mg_table'])


# --- weights ---------------------------------------------------------------------------------------------------------
def _seg_dist(p, a, b):
    d = b - a
    t = np.clip(((p - a) @ d) / max(d @ d, 1e-9), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * d), axis=1)


def _distance_weights(p, t, bones, power):
    D = np.stack([_seg_dist(p, np.array(t[b]['head']), np.array(t[b]['tail'])) for b in bones], 1)
    D = np.maximum(D, 1e-4)
    return (D.min(1, keepdims=True) / D) ** power


def _heat(LO, idx, t, bones, it=160, stiff=1.0):
    """Bone heat on the mesh itself: every vertex is pulled to its nearest bone by 1/d^2 and diffuses along the surface.

    Own Jacobi solver: Blender's ARMATURE_AUTO fails without an error on layered or hollow meshes ("failed to find solution").
    """
    p = co(LO)
    D = np.stack([_seg_dist(p, np.array(t[b]['head']), np.array(t[b]['tail'])) for b in bones], 1)
    near = np.maximum(D.min(1), 0.004)
    S = (D < near[:, None] * 1.05).astype(float)
    S /= S.sum(1, keepdims=True)
    e = edges(LO)
    keep = np.isin(e[:, 0], idx) & np.isin(e[:, 1], idx)
    i, j = e[keep, 0], e[keep, 1]
    k = 1 / np.maximum(np.linalg.norm(p[i] - p[j], axis=1), 0.002) ** 2
    n = len(p)
    deg = np.maximum(np.bincount(i, minlength=n) + np.bincount(j, minlength=n), 1)
    ksum = (np.bincount(i, k, n) + np.bincount(j, k, n)) * 4 / deg
    H = stiff / near ** 2
    W = S.copy()
    for _ in range(it):
        A = np.stack([np.bincount(i, k * W[j, c], n) + np.bincount(j, k * W[i, c], n) for c in range(len(bones))], 1) * (4 / deg)[:, None]
        W = (A + H[:, None] * S) / (ksum + H)[:, None]
    return W[idx]


def bind(LO, arm, rules=None, method='heat', smooth=2, max_inf=4):
    """Skin the baked mesh. Per part: bone=None automatic, 'bone' rigid, [bones] restricted (cloth on its chains).

    Rules come from Parts.add(bone=...) (stored on the mesh); `rules` {part: bone} overrides them. method: 'heat' (surface diffusion) or 'distance'.
    """
    t = table(arm)
    meta = json.loads(LO['mg_parts'])
    part = get_attr(LO, 'mg_part')
    names = [b for b in t if t[b].get('deform', True)]
    W = np.zeros((len(part), len(names)))
    P = co(LO)
    body = [b for b in names if b != 'root' and not t[b]['chain']]
    rule = {m['name']: (rules or {}).get(m['name'], m['bone']) for m in meta}
    auto = np.nonzero(np.isin(part, [i for i, m in enumerate(meta) if rule[m['name']] is None]))[0]
    if len(auto):
        w = _heat(LO, auto, t, body) if method == 'heat' else _distance_weights(P[auto], t, body, 5)
        if method == 'heat' and not np.isfinite(w).all():
            log('heat failed, using distances')
            w = _distance_weights(P[auto], t, body, 5)
        W[np.ix_(auto, [names.index(b) for b in body])] = w
    for i, m in enumerate(meta):
        idx, r = np.nonzero(part == i)[0], rule[m['name']]
        if isinstance(r, str):
            W[idx, names.index(r)] = 1
        elif r:
            bones = [b for x in r for b in ([x] if x in t else [c for c in t if t[c]['chain'] == x])]
            W[np.ix_(idx, [names.index(b) for b in bones])] = _distance_weights(P[idx], t, bones, m.get('power', 4))
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    soft = np.isin(part, [i for i, m in enumerate(meta) if not isinstance(rule[m['name']], str)])
    if smooth and soft.any():
        S = smooth_field(LO, W, smooth, 0.6)
        W[soft] = S[soft]
    cut = np.sort(W, 1)[:, -max_inf][:, None]
    W[(W < cut) | (W < 0.02)] = 0
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    LO.vertex_groups.clear()
    for j, b in enumerate(names):
        vg = LO.vertex_groups.new(name=b)
        nz = np.nonzero(W[:, j])[0]
        for i in nz:
            vg.add([int(i)], float(W[i, j]), 'REPLACE')
    LO.parent = arm
    LO.matrix_parent_inverse.identity()
    for m in [m for m in LO.modifiers if m.type == 'ARMATURE']:
        LO.modifiers.remove(m)
    LO.modifiers.new('Armature', 'ARMATURE').object = arm
    return W


# --- sockets ---------------------------------------------------------------------------------------------------------
def socket(arm, name, bone, loc, along=(0, 0, 1), edge=None):
    """Empty parented to a bone. After export its +Y axis is `along` (grip -> blade) and +X is `edge` (cutting edge)."""
    z = Vector(along).normalized()
    x = Vector(edge if edge is not None else ((1, 0, 0) if abs(z.x) < 0.9 else (0, -1, 0)))
    x = (x - z * x.dot(z)).normalized()
    M = Matrix((x, z.cross(x), z)).transposed().to_4x4()
    M.translation = Vector(loc)
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.08
    bpy.context.scene.collection.objects.link(e)
    e.parent, e.parent_type, e.parent_bone = arm, 'BONE', bone
    b = arm.data.bones[bone]
    e.matrix_parent_inverse.identity()
    e.matrix_basis = (b.matrix_local @ Matrix.Translation((0, b.length, 0))).inverted() @ M
    s = json.loads(arm.get('mg_sockets', '{}'))
    s[name] = dict(bone=bone, matrix=[list(r) for r in M])
    arm['mg_sockets'] = json.dumps(s)
    return e


def sockets(arm, grip=0.6, palm=0.018, right=None, left=None, chest=None, head=None):
    """The five required sockets. Weapons point forward from a hanging fist (blade +Y, cutting edge away from the forearm).

    right/left: dict(loc=, along=, edge=) overrides in rest-pose space.
    """
    t = table(arm)
    for side, o in (('Right', right), ('Left', left)):
        sfx = '_R' if side == 'Right' else '_L'
        h0, h1 = J(t, 'hand' + sfx), J(t, 'hand' + sfx, 1)
        d = unit(h1 - h0)
        inward = unit(np.cross(d, [0, -1, 0])) * (1 if sfx == '_R' else -1)
        k = dict(loc=J(t, 'hand' + sfx, grip) + inward * palm, along=(0, -1, 0), edge=d)
        k.update(o or {})
        socket(arm, f'Socket_{side}Hand', 'hand' + sfx, **k)
    socket(arm, 'Socket_Chest', 'chest', chest if chest is not None else J(t, 'chest', 0.55))
    socket(arm, 'Socket_Head', 'head', head if head is not None else J(t, 'head', 1.0))
    socket(arm, 'Socket_Ground', 'root', (0, 0, 0))
