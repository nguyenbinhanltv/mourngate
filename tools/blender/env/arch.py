"""Builds public/assets/env/arch.glb: the architecture kit, one mesh node per KIT id with file 'arch'.

node tools/blender/env/arch.mjs             everything that is out of date, through the machine queue
python3.13 arch.py glb [piece ...]          geometry, occlusion and the GLB (needs the atlases of arch_tex.py --pack), about 15 s
python3.13 arch.py check                    names, sizes, triangles, materials against src/contracts/kit.ts
blender ... --python arch.py -- sheet [group ...]     contact sheets (floors arena walls openings carved earth), Cycles on the CPU

Pipeline: arch_hf.py cuts stone in height fields; arch_floors.py, arch_masonry.py and arch_ground.py are the sculpts;
arch_tex.py packs them into atlases; arch_geo.py, arch_mason.py build geometry from those stones; the pieces are in
arch_paving.py (floors, arena), arch_walls.py, arch_carved.py and arch_rocks.py. Only numpy, so none of it needs Blender's UI,
its GPU or a render: Blender is used to look at the result.
"""
import json
import math
import pathlib
import re
import struct
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np

from arch_geo import Mesh, ROOT, WORK, unit

GLB = ROOT / 'public/assets/env/arch.glb'
# The atlas is stored brighter by this factor, vertex colours darker, so that a stone can also be lighter than the average.
HEAD = dict(floor=1.0, yard=1.3, earth=1.15)
NAME = dict(floor='arch_floor', yard='arch_stone', earth='arch_earth')
TINT = dict(finial=.9, arena_center=.95)
TINT.update({n: (1, .99, 1) for n in ('wall_4', 'wall_2', 'wall_corner', 'wall_end', 'wall_niche_4', 'wall_window_4', 'pillar', 'pillar_slim')})      # stone under the torches: their light sits at the yellow end of its range


def contract():
    """KIT entries of file 'arch': id -> (width, depth, height), read from the TypeScript source."""
    s = (ROOT / 'src/contracts/kit.ts').read_text()
    return {n: tuple(float(x) for x in q.split(',')) for n, q in re.findall(r"(\w+): P\('arch', ([\d.]+, [\d.]+, [\d.]+)", s)}


def library():
    import arch_carved
    import arch_paving
    import arch_rocks
    import arch_walls
    return {**arch_paving.PIECES, **arch_walls.PIECES, **arch_carved.PIECES, **arch_rocks.PIECES}


# --- occlusion ------------------------------------------------------------------------------------------------------------
def occlusion(P, N, I, ground=True):
    """Large-scale occlusion per vertex: rays through a voxel image of the piece. The atlas holds the fine part."""
    ext = np.ptp(P, axis=0)
    h = float(np.clip(ext.max() / 90, .035, .09))
    lo = P.min(0) - 3 * h
    n = np.ceil((P.max(0) + 3 * h - lo) / h).astype(int)
    G = np.zeros(n, bool)
    a, b, c = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    k = np.maximum(1, np.ceil(np.maximum.reduce([np.linalg.norm(b - a, axis=1), np.linalg.norm(c - a, axis=1), np.linalg.norm(c - b, axis=1)]) / (h * .7))).astype(int)
    for q in np.unique(k):
        on = k == q
        u, v = np.meshgrid(np.arange(q + 1) / q, np.arange(q + 1) / q)
        w = (u + v) <= 1 + 1e-9
        u, v = u[w][None, :, None], v[w][None, :, None]
        s = (a[on][:, None] * (1 - u - v) + b[on][:, None] * u + c[on][:, None] * v).reshape(-1, 3)
        j = ((s - lo) / h).astype(int)
        G[j[:, 0], j[:, 1], j[:, 2]] = True
    i = np.arange(56) + .5                                              # Fibonacci sphere
    y = 1 - 2 * i / 56
    t = math.pi * (1 + 5 ** .5) * i
    D = np.stack([np.cos(t) * np.sqrt(1 - y * y), y, np.sin(t) * np.sqrt(1 - y * y)], 1)
    steps = h * np.array([1.0, 2.0, 3.1, 4.5, 6.2, 8.5, 11.5, 15.5, 21, 28])
    fall = np.linspace(1, .25, len(steps))
    O = P + N * h * 1.75
    occ, tot = np.zeros(len(P)), np.zeros(len(P))
    for d in D:
        w = np.clip(N @ d, 0, None)
        hit = np.zeros(len(P))
        for s, f in zip(steps, fall):
            q = O + d * s
            j = ((q - lo) / h).astype(int)
            ok = ((j >= 0) & (j < n)).all(1)
            j = np.clip(j, 0, n - 1)
            full = ok & G[j[:, 0], j[:, 1], j[:, 2]]
            if ground:
                full |= q[:, 1] < -.01
            hit = np.maximum(hit, full * f)
        occ += w * hit
        tot += w
    return 1 - occ / np.maximum(tot, 1e-6)


def build(names=None):
    lib = library()
    kit = contract()
    out = []
    for n in [*kit, *(x for x in names or () if x not in kit)]:         # a piece the contract does not know yet only comes when it is named
        if n not in lib or (names and n not in names):
            continue
        t = time.time()
        atlas, fn = lib[n]
        if not (WORK / f'atlas_{atlas}_color.png').exists():
            print(f'{n}: atlas {atlas} is not packed yet', flush=True)
            continue
        m = Mesh(n, atlas)
        fn(m)
        d = m.done()
        flat = n.startswith('floor_') or n in ('arena_wedge_a', 'arena_wedge_b', 'arena_center')
        c = d['C'] * TINT.get(n, 1)
        if not flat:
            floor = not n.startswith(('cliff', 'gate_grille', 'gate_leaf'))
            ao = occlusion(d['P'], d['N'], d['I'], floor)
            ao = np.clip(ao * 1.12, 0, 1)
            k = .3 + .7 * ao ** 1.15
            c = c * np.where(d['X'], k, .5 + .5 * k)[:, None]
        d['C'] = c
        out.append(d)
        print(f'{n}: {len(d["I"])} triangles, {len(d["P"])} vertices, {time.time() - t:.1f} s', flush=True)
    return out


# --- GLB ---------------------------------------------------------------------------------------------------------------------
def webp(src, quality, gain=1.0, size=None):
    import OpenImageIO as oiio
    import arch_hf as hf
    a = hf.load(src)
    if gain != 1:
        l = np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
        a = hf.to_srgb(np.clip(l * gain, 0, 1))
    if 'normal' in str(src):                                            # length 1 again after 8 bits
        v = a * 2 - 1
        a = v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-6) * .5 + .5
    f = WORK / (pathlib.Path(src).stem + '.webp')
    hf.save(f, a, quality)
    return f.read_bytes()


def export(pieces, path=GLB):
    """glTF binary with shared materials, float positions and normals, 16 bit uv, 8 bit colour."""
    J = dict(asset=dict(version='2.0', generator='mourngate arch.py'), scene=0, scenes=[dict(name='arch', nodes=[])], nodes=[], meshes=[], accessors=[], bufferViews=[], materials=[], textures=[], images=[],
             samplers=[dict(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071)], extensionsUsed=['EXT_texture_webp'], extensionsRequired=['EXT_texture_webp'])
    B = bytearray()

    def view(b, target=None):
        while len(B) % 4:
            B.append(0)
        J['bufferViews'].append(dict(buffer=0, byteOffset=len(B), byteLength=len(b), **({'target': target} if target else {})))
        B.extend(b)
        return len(J['bufferViews']) - 1

    def acc(a, ctype, kind, target=34962, norm=False, **kw):
        J['accessors'].append(dict(bufferView=view(a.tobytes(), target), componentType=ctype, count=len(a) if kind != 'SCALAR' else a.size, type=kind, **({'normalized': True} if norm else {}), **kw))
        return len(J['accessors']) - 1
    used = [a for a in NAME if any(d['atlas'] == a for d in pieces)]
    for a in used:
        for k, q in (('color', 88), ('normal', 90), ('orm', 86)):
            J['images'].append(dict(name=f'arch_{a}_{k}', mimeType='image/webp', bufferView=view(webp(WORK / f'atlas_{a}_{k}.png', q, HEAD[a] if k == 'color' else 1))))
            J['textures'].append(dict(sampler=0, extensions=dict(EXT_texture_webp=dict(source=len(J['images']) - 1))))
        t = len(J['textures'])
        J['materials'].append(dict(name=NAME[a], pbrMetallicRoughness=dict(baseColorTexture=dict(index=t - 3), metallicRoughnessTexture=dict(index=t - 1), metallicFactor=1, roughnessFactor=1), normalTexture=dict(index=t - 2), occlusionTexture=dict(index=t - 1)))
    x = z = deep = 0.0
    for d in pieces:
        P = d['P'].astype('<f4')
        C = np.clip(d['C'] / HEAD[d['atlas']], 0, 1)
        C = np.concatenate([np.round(C * 255), np.full((len(C), 1), 255)], 1).astype(np.uint8)
        T = np.round(np.clip(d['T'], 0, 1) * 65535).astype('<u2')
        I = d['I'].astype('<u2' if len(P) < 65536 else '<u4')
        at = dict(POSITION=acc(P, 5126, 'VEC3', min=P.min(0).tolist(), max=P.max(0).tolist()), NORMAL=acc(unit(d['N']).astype('<f4'), 5126, 'VEC3'), TEXCOORD_0=acc(T, 5123, 'VEC2', norm=True), COLOR_0=acc(C, 5121, 'VEC4', norm=True))
        J['meshes'].append(dict(name=d['name'], primitives=[dict(attributes=at, indices=acc(I.ravel(), 5123 if I.dtype == '<u2' else 5125, 'SCALAR', 34963), material=used.index(d['atlas']))]))
        w, dp = np.ptp(P[:, 0]), np.ptp(P[:, 2])
        if x + w > 40:
            x, z, deep = 0.0, z - deep - 1.5, 0.0
        node = dict(name=d['name'], mesh=len(J['meshes']) - 1, translation=[round(float(x - P[:, 0].min()), 3), 0, round(float(z - P[:, 2].max()), 3)])
        x, deep = x + w + 1, max(deep, dp)
        J['nodes'].append(node)
        J['scenes'][0]['nodes'].append(len(J['nodes']) - 1)
        kids = []
        for e, p in d['empties'].items():
            J['nodes'].append(dict(name=e, translation=[float(v) for v in p]))
            kids.append(len(J['nodes']) - 1)
        if kids:
            node['children'] = kids
    J['buffers'] = [dict(byteLength=len(B))]
    j = json.dumps(J, separators=(',', ':')).encode()
    j += b' ' * (-len(j) % 4)
    while len(B) % 4:
        B.append(0)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp')
    tmp.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(j) + len(B)) + struct.pack('<I4s', len(j), b'JSON') + j + struct.pack('<I4s', len(B), b'BIN\0') + bytes(B))
    tmp.replace(path)
    print(f'{path.relative_to(ROOT)}: {len(pieces)} pieces, {path.stat().st_size / 1e6:.1f} MB', flush=True)


def read(path=GLB):
    b = path.read_bytes()
    n = struct.unpack_from('<I', b, 12)[0]
    J = json.loads(b[20:20 + n])
    base = 28 + n

    def get(i):
        a = J['accessors'][i]
        v = J['bufferViews'][a['bufferView']]
        t = {5126: '<f4', 5123: '<u2', 5121: 'u1', 5125: '<u4'}[a['componentType']]
        k = dict(SCALAR=1, VEC2=2, VEC3=3, VEC4=4)[a['type']]
        return np.frombuffer(b, t, a['count'] * k, base + v['byteOffset']).reshape(-1, k)
    return J, get, b, base


LIMIT = [(r'floor_(border|border_corner|grate|tomb)', 60, 1400), (r'floor_medallion|arena_center', 600, 6000), (r'floor_', 250, 2500), (r'arena_', 600, 6000), (r'facade', 2000, 12500), (r'pillar$|pillar_slim', 1500, 5200), (r'', 100, 4300)]


# Deviations that were looked at and accepted. They are still printed; only notes that are not in this list make `check` fail.
KNOWN = {
    # An arc: its ends lie 0.47 m further in than its middle, and the bed reaches under the paving.
    'arena_rim': ('pivot off by -0.',), 'arena_rim_b': ('pivot off by -0.',), 'arena_rim_c': ('pivot off by -0.',),
    'arch_4': ('z 0.85',),                                              # chipped plinth stones, 2.5 cm on each side
    'cornice_broken': ('z 1.06',),
    'floor_border_corner': ('triangles',),                              # 0.5 m square, nothing more to model
}


def check(path=GLB):
    """Prints a table and returns the number of broken rules that are not in KNOWN."""
    J, get, b, base = read(path)
    kit = contract()
    bad = known = 0
    seen = {}
    print(f'{"piece":18} {"size x z y":22} {"contract":18} {"tris":>6} px/m   notes')
    for nd in [J['nodes'][i] for i in J['scenes'][0]['nodes']]:
        n = nd['name']
        pr = J['meshes'][nd['mesh']]['primitives']
        A = pr[0]['attributes']
        P, N, T, I = get(A['POSITION']), get(A['NORMAL']), get(A['TEXCOORD_0']) / 65535, get(pr[0]['indices']).reshape(-1, 3)
        lo, hi = P.min(0), P.max(0)
        flat = n.startswith('floor_') or n.startswith('arena_wedge') or n == 'arena_center'
        below = -lo[1] if not flat else 0                               # buried feet do not count
        s = (hi[0] - lo[0], hi[2] - lo[2], hi[1] - (0 if below > 0 else lo[1]))
        notes = []
        if n not in kit:
            notes.append('UNKNOWN ID')
        else:
            for a, w, e in zip('xzy', s, kit[n]):
                if abs(w - e) > max(.06 * e, .05):
                    notes.append(f'{a} {w:.2f} instead of {e}')
            for a, i in ((0, 'x'), (2, 'z')):
                off = (lo[a] + hi[a]) / 2 - (6.5 if n.startswith('arena_wedge') and a == 2 else 0)
                if abs(off) > max(.05, .04 * (hi[a] - lo[a])):
                    notes.append(f'pivot off by {off:.2f} in {i}')
        if flat and not -.03 < np.quantile(P[N[:, 1] > .9][:, 1], .9) < .04:
            notes.append('top is not at 0')
        k = len(I)
        for pat, a, z in LIMIT:
            if re.match(pat, n):
                if not a <= k <= z:
                    notes.append(f'triangles outside {a}-{z}')
                break
        if not np.isfinite(P).all() or not np.isfinite(N).all() or abs(np.linalg.norm(N, axis=1) - 1).max() > .01:
            notes.append('bad normals')
        e1, e2, u1, u2 = P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]], T[I[:, 1]] - T[I[:, 0]], T[I[:, 2]] - T[I[:, 0]]
        area = np.linalg.norm(np.cross(e1, e2), axis=1)
        px = 1536 if J['materials'][pr[0]['material']]['name'] == NAME['earth'] else 2048
        dens = np.sqrt(np.abs(u1[:, 0] * u2[:, 1] - u1[:, 1] * u2[:, 0]) / np.maximum(area, 1e-9)) * px
        o = np.argsort(dens)
        w = np.cumsum(area[o]) / area.sum()
        q = [dens[o][min(len(o) - 1, np.searchsorted(w, f))] for f in (.1, .5, .9)]
        seen[n] = k
        ok = [x.startswith(KNOWN.get(n, ('\0',))) for x in notes]
        bad += ok.count(False)
        known += ok.count(True)
        notes = [x + (' (accepted)' if y else '') for x, y in zip(notes, ok)]
        print(f'{n:18} {s[0]:5.2f} x{s[1]:5.2f} x{s[2]:5.2f}   {" x ".join(f"{v:g}" for v in kit.get(n, ())):18} {k:6} {q[0]:3.0f}/{q[1]:3.0f}/{q[2]:3.0f}  {"; ".join(notes)}')
    lost = [n for n in kit if n not in seen]
    if lost:
        print('missing:', ', '.join(lost))
    im = [(i['name'], J['bufferViews'][i['bufferView']]['byteLength'] // 1000) for i in J['images']]
    print(f'{len(seen)} of {len(kit)} pieces, {sum(seen.values())} triangles, materials {[m["name"] for m in J["materials"]]}, {len(b) / 1e6:.2f} MB; images kB {im}; {bad + len(lost)} problems, {known} accepted deviations')
    return bad + len(lost)


# --- looking at it (inside Blender) ------------------------------------------------------------------------------------------------
GROUPS = dict(floors=r'floor_.*|arena_center', arena=r'arena_.*', walls=r'wall_.*|railing.*', openings=r'arch_.*|gate_.*|facade', carved=r'pillar.*|stair.*|finial|cornice.*|buttress', earth=r'cliff.*|rock.*|snow.*')


def sheet(group, path=GLB, width=1600):
    """Pieces in rows from the game's angle, even light. Cycles on the CPU. A group of GROUPS or a pattern of names."""
    import bpy
    import preview_scene as V
    V.start(width, width * 9 // 16, 20)
    kit = V.load(path)
    names, out = [GROUPS.get(group, group)], str(WORK / f'sheet_{group if group in GROUPS else "part"}.png')
    order = [n for n in kit if not names or n in names or any(re.fullmatch(x, n) for x in names)]
    x = z = deep = 0.0
    row = []
    total = sum(kit[n]['size'][0] + .8 for n in order)
    wide = max(10, math.sqrt(total * 4.2) * 1.5) if len(order) > 3 else 99
    for n in order:
        s = kit[n]['size']
        if x + s[0] > wide and row:
            z -= deep + max(kit[q]['size'][2] for q in (*[a for a, _ in row], n)) * .62 + .8
            x = deep = 0.0
            row = []
        V.put(kit, n, x - kit[n]['lo'][0], z - kit[n]['hi'][2], y=0 if n.startswith(('floor', 'arena')) else -.17)
        row.append((n, x))
        x, deep = x + s[0] + .8, max(deep, s[1])
    V.sheet_view(out)


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    stage, rest = (a or ['glb'])[0], a[1:]
    if stage == 'glb':
        export(build(rest), GLB if not rest else WORK / 'part.glb')
        if not rest:
            check()
    elif stage == 'check':
        sys.exit(1 if check(pathlib.Path(rest[0]) if rest else GLB) else 0)
    elif stage == 'sheet':
        for g in rest or GROUPS:
            sheet(g)
