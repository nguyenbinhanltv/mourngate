"""GLB export, anim-events.json and a check that reads the written file back."""
import json
import pathlib
import struct

import bpy
import numpy as np

from .util import log, select, tri_count

REQUIRED_SOCKETS = ('Socket_RightHand', 'Socket_LeftHand', 'Socket_Chest', 'Socket_Head', 'Socket_Ground')
EVENT_TYPES = ('hit_start', 'hit_end', 'vfx_spawn', 'sfx_cue', 'footstep', 'cancel_window')


def _export(path, **kw):
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    have = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    o = dict(filepath=str(path), export_format='GLB', use_selection=True, export_yup=True, export_apply=False, export_texcoords=True, export_normals=True, export_tangents=False,
             export_materials='EXPORT', export_image_format='WEBP', export_image_quality=90, export_cameras=False, export_lights=False, export_extras=False, export_morph=False,
             export_draco_mesh_compression_enable=False, export_meshopt_compression_enable=False, export_use_gltfpack=False, export_vertex_color='NONE', export_attributes=False)
    o.update(kw)
    bpy.ops.export_scene.gltf(**{k: v for k, v in o.items() if k in have})
    log(f'wrote {path} {path.stat().st_size / 1e6:.2f} MB')
    return path


def character(arm, LO, path, clips=(), quality=90):
    """Skinned GLB: the mesh (or a list of meshes, one per material), deform bones, sockets and one animation per clip."""
    from .animate import play, rest
    for c in clips:                                                     # without animation_data the exporter silently drops every action
        play(arm, c.name)
    rest(arm)
    keep = {c.name for c in clips}
    for a in list(bpy.data.actions):
        if a.name not in keep:
            bpy.data.actions.remove(a)
    bpy.context.scene.frame_set(0)
    socks = [o for o in bpy.data.objects if o.parent == arm and o.type == 'EMPTY']
    select([arm] + (list(LO) if isinstance(LO, (list, tuple)) else [LO]) + socks, arm)
    return _export(path, export_image_quality=quality, export_skins=True, export_def_bones=True, export_influence_nb=4, export_all_influences=False, export_rest_position_armature=True,
                   export_animations=bool(clips), export_animation_mode='ACTIONS', export_force_sampling=True, export_frame_range=False, export_frame_step=1, export_anim_slide_to_zero=True,
                   export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=False, export_reset_pose_bones=True, export_anim_single_armature=True)


def static(objs, path, quality=90):
    """Static GLB: every object is one node with its own name; pivot = its origin (props: base centre on the ground)."""
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    select(objs)
    return _export(path, export_image_quality=quality, export_animations=False, export_skins=False)


def events(clips, path, character, height, triangles=None):
    """Write anim-events.json (AnimEventsFile, version 1) from the clip table."""
    d = dict(version=1, character=character, height=round(float(height), 3))
    if triangles:
        d['triangles'] = int(triangles)
    d['clips'] = {}
    for c in clips:
        e = dict(duration=round(c.duration, 4), loop=c.loop)
        if c.stride:
            e['stride'] = round(float(c.stride), 3)
        e['events'] = [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in x.items()} for x in c.events]
        d['clips'][c.name] = e
        for x in c.events:
            assert x['type'] in EVENT_TYPES and 0 <= x['t'] <= 1, f'{c.name}: bad event {x}'
            assert x['type'] != 'cancel_window' or x['t'] <= x.get('end', -1) <= 1, f'{c.name}: cancel_window needs end'
            assert x.get('socket', 'Socket_Head') in REQUIRED_SOCKETS, f'{c.name}: unknown socket {x}'
    p = pathlib.Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(d, indent=2) + '\n')
    log(f'wrote {p}')
    return d


# --- finished files --------------------------------------------------------------------------------------------------
def cut_order(glb, body, order):
    """Put the triangles of a finished skinned GLB into a given order of parts; only the bytes of the index change.

    body: the baked mesh the file was written from (mg_part, mg_parts). order: [(cut, [part, ...]), ...] names every part once; `cut` names the
    place where the group begins, None for the first one. One draw range can then leave out the groups at both ends (docs/gear-on-body.md, 2.1).
    Returns ([[part, triangles], ...], {cut: first triangle}). Raises when a triangle belongs to two parts or a vertex to both sides of a cut.
    """
    from mathutils.kdtree import KDTree
    from .util import co, get_attr
    glb = pathlib.Path(glb)
    names = [m['name'] for m in json.loads(body['mg_parts'])]
    want = [n for _, group in order for n in group]
    if sorted(want) != sorted(names):
        raise ValueError(f'{glb.name}: the order must name every part once; missing {sorted(set(names) - set(want))}, unknown {sorted(set(want) - set(names))}')
    g = Glb(glb)
    (_, _, mesh), = g.meshes()
    prim, = mesh['primitives']
    # The file knows no parts, and nothing promises that the exporter keeps the order of the faces: every corner is looked up by its place.
    part, p = get_attr(body, 'mg_part').astype(int), co(body)
    kd = KDTree(len(p))
    for i, q in enumerate(p):
        kd.insert(q, i)
    kd.balance()
    v = g.acc(prim['attributes']['POSITION'])[:, (0, 2, 1)] * (1, -1, 1)
    near = [{int(part[i]) for _, i, _ in kd.find_range(q, 2e-6)} for q in v]
    tri = g.acc(prim['indices']).reshape(-1, 3)
    of = np.empty(len(tri), int)
    for k, (a, b, c) in enumerate(tri):
        both = near[a] & near[b] & near[c]                               # two parts may touch in a point, never in a whole triangle
        if len(both) != 1:
            raise ValueError(f'{glb.name}: triangle {k} belongs to {sorted(names[i] for i in both) or "no part of the mesh"}')
        of[k], = both
    rank = np.array([want.index(n) for n in names])
    new = np.argsort(rank[of], kind='stable')                            # inside a part the triangles keep their order: a second run changes nothing
    tri, of = tri[new], of[new]
    parts = [[n, int((of == names.index(n)).sum())] for n in want]
    cuts, at, size = {}, 0, dict(parts)
    for cut, group in order:
        if cut:
            cuts[cut] = at
            shared = np.intersect1d(tri[:at], tri[at:])
            if len(shared):
                raise ValueError(f'{glb.name}: {len(shared)} vertices on both sides of the cut {cut}')
        at += sum(size[n] for n in group)
    a = g.j['accessors'][prim['indices']]
    view = g.j['bufferViews'][a['bufferView']]
    raw = bytearray(glb.read_bytes())
    at = len(raw) - len(g.bin) + view.get('byteOffset', 0) + a.get('byteOffset', 0)
    out = tri.astype(_CT[a['componentType']]).tobytes()
    raw[at:at + len(out)] = out
    glb.write_bytes(raw)
    log(f'{glb.name}: {len(parts)} parts, cuts {cuts}')
    return parts, cuts


def pack(glb):
    """Rewrite a gear piece in small types that plain glTF 2.0 allows: joints u8, weights normalised u8 (exactly 255 in sum), uv normalised u16,
    index u16: 36 bytes per vertex instead of 52. Pictures, skeleton and materials keep their bytes."""
    glb = pathlib.Path(glb)
    g = Glb(glb)
    (_, _, mesh), = g.meshes()
    prim, = mesh['primitives']
    at = prim['attributes']
    w = g.acc(at['WEIGHTS_0']).astype(float)
    w = w / w.sum(1, keepdims=True) * 255
    q = np.floor(w).astype(int)
    rest = 255 - q.sum(1)                                                # what rounding down left over goes to the largest remainders
    q += np.argsort(np.argsort(-(w - q), 1, kind='stable'), 1, kind='stable') < rest[:, None]
    joints = np.where(q > 0, g.acc(at['JOINTS_0']), 0)
    uv = g.acc(at['TEXCOORD_0']).astype(float)
    n = len(uv)
    if uv.min() < 0 or uv.max() > 1 or joints.max() > 255 or n > 65535 or (q.sum(1) != 255).any():
        raise ValueError(f'{glb.name}: uv {uv.min():.4f} to {uv.max():.4f}, joint {joints.max()}, {n} vertices: does not fit into the packed types')
    small = {at['WEIGHTS_0']: (q.astype('u1'), 5121, True), at['JOINTS_0']: (joints.astype('u1'), 5121, False),
             at['TEXCOORD_0']: (np.round(uv * 65535).astype('<u2'), 5123, True), prim['indices']: (g.acc(prim['indices']).astype('<u2'), 5123, False)}
    j = g.j
    data = {}
    for i, a in enumerate(j['accessors']):
        if i in small:
            arr, a['componentType'], norm = small[i]
            a.pop('normalized', None)
            if norm:
                a['normalized'] = True
            data[a['bufferView']] = arr.tobytes()
    blob = bytearray()
    for i, v in enumerate(j['bufferViews']):
        b = data.get(i, g.bin[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])
        v['byteOffset'], v['byteLength'] = len(blob), len(b)
        blob += b + bytes(-len(b) % 4)
    j['buffers'][0]['byteLength'] = len(blob)
    head = json.dumps(j, separators=(',', ':')).encode()
    head += b' ' * (-len(head) % 4)
    before = glb.stat().st_size
    glb.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(blob)) + struct.pack('<I4s', len(head), b'JSON') + head + struct.pack('<I4s', len(blob), b'BIN\0') + blob)
    log(f'packed {glb.name}: {before} -> {glb.stat().st_size} bytes, {n} vertices')
    return glb


# --- check -----------------------------------------------------------------------------------------------------------
_CT = {5120: 'i1', 5121: 'u1', 5122: 'i2', 5123: 'u2', 5125: 'u4', 5126: 'f4'}
_NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class Glb:
    """Minimal reader: exactly what three.js will see."""

    def __init__(self, path):
        b = pathlib.Path(path).read_bytes()
        n = struct.unpack('<I', b[12:16])[0]
        self.j = json.loads(b[20:20 + n])
        self.bin = b[20 + n + 8:]
        self.nodes = self.j['nodes']
        self.names = [x.get('name', '') for x in self.nodes]
        self.world = {}
        for r in self.j['scenes'][self.j.get('scene', 0)]['nodes']:
            self._walk(r, np.eye(4))

    def _walk(self, i, M):
        n = self.nodes[i]
        if 'matrix' in n:
            L = np.array(n['matrix'], float).reshape(4, 4).T
        else:
            x, y, z, w = n.get('rotation', (0, 0, 0, 1))
            L = np.eye(4)
            L[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * np.array(n.get('scale', (1, 1, 1)))
            L[:3, 3] = n.get('translation', (0, 0, 0))
        self.world[i] = M @ L
        for c in n.get('children', ()):
            self._walk(c, self.world[i])

    def acc(self, i):
        a = self.j['accessors'][i]
        v = self.j['bufferViews'][a['bufferView']]
        c, t = _NC[a['type']], np.dtype(_CT[a['componentType']])
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        st = v.get('byteStride') or t.itemsize * c
        raw = np.frombuffer(self.bin, np.uint8, st * (a['count'] - 1) + t.itemsize * c, o)
        idx = np.arange(a['count'])[:, None] * st + np.arange(t.itemsize * c)
        x = raw[idx].tobytes()
        out = np.frombuffer(x, t).reshape(a['count'], c)
        return out / np.iinfo(t).max if a.get('normalized') else out

    def pos(self, name):
        return self.world[self.names.index(name)]

    def meshes(self):
        for i, n in enumerate(self.nodes):
            if 'mesh' in n and i in self.world:
                yield i, n, self.j['meshes'][n['mesh']]

    def triangles(self):
        return sum(self.j['accessors'][p['indices']]['count'] // 3 for _, _, m in self.meshes() for p in m['primitives'])


def check(path, clips=None, height=None, max_tris=None, events_path=None, skinned=True, meshes=1, tol=0.12, reimport=True):
    """Read the GLB back and assert scale, feet, forward axis, sockets, clips, triangles, influences, textures. Raises with every problem."""
    g = Glb(path)
    bad, info = [], {}
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    for i, n, m in g.meshes():
        M = np.eye(4) if 'skin' in n else g.world[i]
        for p in m['primitives']:
            v = g.acc(p['attributes']['POSITION']) @ M[:3, :3].T + M[:3, 3]
            lo, hi = np.minimum(lo, v.min(0)), np.maximum(hi, v.max(0))
            if 'skin' in n:
                w = g.acc(p['attributes']['WEIGHTS_0'])
                info['influences'] = max(info.get('influences', 0), int((w > 0).sum(1).max()))
                if 'JOINTS_1' in p['attributes']:
                    bad.append('more than 4 influences (JOINTS_1 present)')
                if abs(w.sum(1) - 1).max() > 0.01:
                    bad.append('weights are not normalised')
    info.update(min=[round(float(x), 3) for x in lo], max=[round(float(x), 3) for x in hi], triangles=g.triangles(), materials=len(g.j.get('materials', [])))
    if abs(lo[1]) > 0.04:
        bad.append(f'feet at y = {lo[1]:.3f}, expected 0')
    if height and abs(hi[1] - height) > tol * height:
        bad.append(f'height {hi[1]:.2f} m, expected {height}')
    if max_tris and info['triangles'] > max_tris:
        bad.append(f"{info['triangles']} triangles, budget {max_tris}")
    used = set(g.j.get('extensionsUsed', []))
    if used & {'KHR_mesh_quantization', 'EXT_meshopt_compression', 'KHR_draco_mesh_compression'}:
        bad.append(f'compressed or quantised: {used}')
    mime = {im.get('mimeType') for im in g.j.get('images', [])}
    if mime - {'image/webp'}:
        bad.append(f'textures are not WebP: {mime}')
    if skinned:
        if info['materials'] != meshes or sum(1 for _ in g.meshes()) != meshes:
            bad.append(f"expected {meshes} mesh(es) with one material each, found {sum(1 for _ in g.meshes())} meshes, {info['materials']} materials")
        for s in REQUIRED_SOCKETS:
            if s not in g.names:
                bad.append(f'missing {s}')
        if 'Socket_Ground' in g.names and (abs(g.pos('Socket_Ground')[:3, 3]).max() > 1e-3 or abs(g.pos('Socket_Ground')[:3, :3] - np.eye(3)).max() > 1e-3):
            bad.append('Socket_Ground is not the identity')
        if 'toe_L' in g.names and 'foot_L' in g.names:
            if g.pos('toe_L')[2, 3] <= g.pos('foot_L')[2, 3]:
                bad.append('toes do not point to +Z: wrong forward axis')
            if g.pos('foot_L')[0, 3] <= 0:
                bad.append('left foot is not on +X')
        if 'Socket_RightHand' in g.names:
            info['weapon_dir(+Y)'] = [round(float(x), 2) for x in g.pos('Socket_RightHand')[:3, 1]]
            info['edge_dir(+X)'] = [round(float(x), 2) for x in g.pos('Socket_RightHand')[:3, 0]]
        info['joints'] = len(g.j['skins'][0]['joints'])
    an = {a.get('name'): max(float(g.acc(s['input'])[-1, 0]) for s in a['samplers']) for a in g.j.get('animations', [])}
    info['clips'] = {k: round(v, 3) for k, v in an.items()}
    if clips is not None:
        want = {c.name: c.duration for c in clips} if clips and not isinstance(clips[0], str) else {c: None for c in clips}
        if set(want) != set(an):
            bad.append(f'clips differ: missing {sorted(set(want) - set(an))}, extra {sorted(set(an) - set(want))}')
        for k, d in want.items():
            if d and k in an and abs(an[k] - d) > 0.02:
                bad.append(f'{k}: {an[k]:.3f} s in the file, {d:.3f} s in the table')
    if events_path:
        ev = json.loads(pathlib.Path(events_path).read_text())
        if set(ev['clips']) != set(an):
            bad.append('anim-events and GLB name different clips')
    if reimport:
        before = set(bpy.data.objects)
        acts = set(bpy.data.actions)
        bpy.ops.import_scene.gltf(filepath=str(path))
        new = [o for o in bpy.data.objects if o not in before]
        info['reimport'] = f"{sum(o.type == 'MESH' for o in new)} mesh, {sum(o.type == 'EMPTY' for o in new)} empties, {sum(tri_count(o) for o in new if o.type == 'MESH' and len(o.data.vertices) and not o.hide_render)} tris"
        for o in new:
            bpy.data.objects.remove(o, do_unlink=True)
        for a in [a for a in bpy.data.actions if a not in acts]:
            bpy.data.actions.remove(a)
    log('check', json.dumps(info))
    if bad:
        raise AssertionError(f'{path}:\n  ' + '\n  '.join(bad))
    log('check OK')
    return info
