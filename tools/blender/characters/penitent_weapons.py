"""Weapons of the Penitent: greatsword, flail_censer, warhammer, falchion. Grip at the origin, blade +Z (glTF +Y), cutting edge +X.

$BL tools/blender/characters/penitent_weapons.py                      # all four
$BL tools/blender/characters/penitent_weapons.py -- greatsword        # one per job on a busy machine
$BL tools/blender/characters/penitent_weapons.py -- sheet             # lineup of the finished files
All hafts reach 0.28 m or more below the origin: the left hand of the two-handed clips sits 0.205 m under the right one.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import mg  # noqa: E402
from mg import export as X, materials as M, preview as V, scene as S, sculpt as K  # noqa: E402

from penitent_lib import bake_maps, baked_mesh, split_bake  # noqa: E402

WORK = mg.ROOT / 'artifacts/art/penitent/weapons'
# The game looks for characters/weapon-<id>/weapon-<id>.glb: weapons belong to an item, not to a hero.
OUT = mg.ROOT / 'public/assets/characters'
N0 = dict(grime_amount=0)


def mats():
    m = dict(
        blade=M.blackened_steel('blade', base='#959893', dark='#636765', light='#b7b9b1', edge='#f0e9d7', edge_amount=1.0, edge_lo=.15, edge_hi=.55, metal=.62, rough=.44, detail=2, patina_amount=.16, streaks=.25, **N0),
        iron=M.rusted_iron('iron', detail=2.5, base='#54483f', light='#75604c', edge='#aaa08c', edge_amount=.8, metal=.65, **N0),
        dark=M.blackened_steel('dark', base='#45484b', dark='#2b2d30', light='#606366', edge='#aaa492', metal=.8, rough=.5, detail=2, **N0),
        bronze=M.bronze('bronze', detail=2.5, patina_amount=.5, base='#7d6538', light='#9a7a44', **N0), leather=M.leather('leather', detail=2, **N0), wood=M.wood('wood', detail=2, **N0),
        rope=M.linen('rope', base='#8b7a5c', dark='#5b4d39', light='#b3a27e', detail=2, **N0), wax=M.wax('wax', base='#8c2f26', dark='#5a1c18', light='#a8473a', tint='#6a241d', edge='#c06a58', dirt='#2a0f0c', **N0),
        ember=M.ember('ember', color='#ff8f3c', strength=2.6))
    return m


def blade(name, zs, xl, xr, th, single=False, fuller=0.0, nz=260, nu=36, notches=(8, 8), depth=(.004, .013), seed=0, mat=None):
    """Flat blade from back line xl(z) to edge line xr(z) with a ground bevel, a fuller and battle notches on either side."""
    r = S.rng(seed)
    z = np.linspace(zs[0], zs[-1], nz)
    q = S.spline(np.column_stack([zs, xl, xr, th]), 400)
    a, b, t = (np.interp(z, q[:, 0], q[:, i]) for i in (1, 2, 3))
    for side, n in enumerate(notches):
        for _ in range(n):
            c, w, d = r.uniform(zs[0] + .12, zs[-1] - .04), r.uniform(.006, .022), r.uniform(*depth)
            k = np.clip(1 - np.abs(z - c + r.uniform(-.3, .3) * w) / w, 0, 1) ** .8 * d
            if side:
                b = b - k
            else:
                a = a + k
    u = np.linspace(-1, 1, nu)
    if single:
        p = np.clip((1 - u) / 1.25, 0, 1) ** .8 * np.clip((u + 1.02) / .08, 0, 1) ** .5
    else:
        p = np.clip((1 - np.abs(u)) / .5, 0, 1)
        p = p - fuller * np.clip(1 - (u / .26) ** 2, 0, 1) ** .5
    rings = []
    for i in range(nz):
        fl = 1 if not fuller else 1.0
        x = (a[i] + b[i]) / 2 + u * max((b[i] - a[i]) / 2, 5e-4)
        y = p * t[i] * fl
        rings.append(np.concatenate([np.column_stack([x, y, np.full(nu, z[i])]), np.column_stack([x[1:-1], -y[1:-1], np.full(nu - 2, z[i])])[::-1]]))
    v, f = S._skin(rings, False, True)
    ob = S._fix(mg.util.new_obj(name, v, f, mat))
    K.displace(ob, .0011, 34, 3, seed + 1, mask=lambda p, n: np.clip(np.abs(n[:, 1]) * 1.4 - .4, 0, 1))
    K.displace(ob, .004, 1.6, 2, seed + 2, vector=True)
    return ob


def spiral(z0, z1, turns, r, n=90):
    a = np.linspace(0, 2 * np.pi * turns, n)
    return np.stack([np.cos(a) * r, np.sin(a) * r, np.linspace(z0, z1, n)], 1)


def greatsword(P, m):
    bl = blade('blade', [.15, .20, .28, .305, .36, .80, 1.12, 1.24, 1.30, 1.335], [-.034, -.034, -.036, -.056, -.062, -.056, -.048, -.042, -.022, .008], [.034, .034, .036, .060, .066, .060, .052, .046, .034, .012],
               [.0105, .011, .011, .0115, .0115, .010, .0085, .007, .005, .002], fuller=.42, seed=3, mat=m['blade'])
    P.add('blade', bl, 940, texel=1.2)
    # the guard is one great coffin nail, driven through the tang; two short ones serve as lugs
    g = [S.nail('g', (-.195, 0, .142), (1, .02, .05), .40, .036, .05, seed=4), S.nail('l1', (-.085, .0, .295), (1, 0, -.05), .175, .017, .05, seed=5), S.tube('c', [(0, 0, .10), (0, 0, .175)], [(.030, .024), (.034, .026)], seg=12)]
    P.add('guard', K.finish(mg.set_mat(mg.util.join(g, 'guard'), m['iron'])), 420)
    P.add('grip', S.tube('grip', [(0, 0, -.29), (0, 0, -.1), (0, 0, .13)], [.0165, .0185, .018], seg=14, sub=24, mat=m['leather']), 130, texel=.8)
    P.add('chain', [S.chain('ch', spiral(-.25, .085, 6.4, .0235, 160), .0245, .0050, seg=5, ring=10, mat=m['iron'], seed=2)], 760, voxel=.0052)
    P.add('tail', S.chain('tl', [(0, 0, -.315), (-.022, .004, -.345), (-.05, .008, -.362), (-.085, .01, -.372)], .026, .0050, seg=6, ring=10, mat=m['iron'], seed=6), 200, texel=.8)
    pm = [S.lathe('pm', [(.006, 0), (.019, -.002), (.024, -.016), (.027, -.034), (.037, -.048), (.040, -.054)], 26, .001, 7, thick=.006, loc=(0, 0, -.278), mat=m['bronze']), S.ball('cl', (0, 0, -.326), .013, seg=10, mat=m['iron'])]
    P.add('pommel', pm, 260)
    wx = K.fuse([S.ball('w', (0, -.024, .142), (.030, .010, .028)), S.ball('w', (.012, -.024, .125), (.018, .009, .022)), S.ball('w', (0, .024, .142), (.028, .010, .030)),
                 S.tube('d', [(-.01, -.028, .13), (-.013, -.024, .10), (-.013, -.022, .082)], [.007, .005, .0065], seg=8), S.tube('d', [(.012, .028, .13), (.014, .024, .10), (.012, .022, .07)], [.007, .005, .0065], seg=8)], .003, 'wax', mat=m['wax'])
    P.add('wax', wx, 260)
    return .32, 1.33


def flail_censer(P, m):
    P.add('haft', K.displace(K.remesh(S.tube('h', [(0, 0, -.29), (.004, 0, 0), (-.002, 0, .22), (0, 0, .41)], [.018, .0205, .020, .021], seg=16, sub=40, mat=m['wood']), .0042), .0014, 30, 3, 1), 200)
    b = [S.tube('b', [(0, 0, z - w), (0, 0, z + w)], [r, r * .97], seg=14, sub=6) for z, w, r in ((-.285, .014, .025), (.13, .010, .0245), (.33, .010, .0245), (.40, .022, .0265))]
    b += [S.tube('eye', [(np.cos(a) * .022, 0, .435 + np.sin(a) * .022) for a in np.linspace(0, 2 * np.pi, 12, endpoint=False)], .0062, seg=8, sub=24, closed=True), S.nail('n', (0, 0, -.30), (0, 0, 1), .03, .026, seed=2)]
    b += [S.nail('sp', (.022, .0, .33), (-1, 0, .1), .055, .012, seed=3), S.nail('sp', (-.022, .0, .395), (1, .1, 0), .055, .012, seed=4)]
    P.add('bands', K.finish(mg.set_mat(mg.util.join(b, 'bands'), m['iron'])), 520)
    P.add('wrap', S.rope('wr', spiral(-.24, .09, 11, .0225, 200), .0068, 2, seg=5, mat=m['rope']), 420, voxel=.005, texel=.8)
    P.add('chain', S.chain('ch', [(0, 0, .445), (.010, 0, .52), (.024, 0, .60), (.034, 0, .665)], .050, .0085, seg=7, ring=12, mat=m['iron'], seed=5), 380)
    c = np.array([.045, 0, .775])
    body = S.lathe('body', [(.006, .125), (.018, .120), (.020, .098), (.045, .088), (.082, .060), (.103, .022), (.106, .0), (.098, -.034), (.070, -.070), (.034, -.088), (.012, -.096)], 48, .0015, 6)
    rims = [S.tube('r', [(np.cos(a) * rr, np.sin(a) * rr, z) for a in np.linspace(0, 2 * np.pi, 24, endpoint=False)], w, seg=8, sub=60, closed=True) for rr, z, w in ((.107, .004, .0085), (.050, .088, .006), (.040, -.086, .006))]
    ob = K.fuse([body] + rims, .0038, 'censer', mat=m['bronze'])
    cuts = []
    for k, (z, rr, n, s) in enumerate(((.042, .096, 8, .0165), (-.034, .100, 7, .0150))):
        for i in range(n):
            a = 2 * np.pi * (i + .3 * k) / n
            cuts.append(S.ball('c', (np.cos(a) * rr, np.sin(a) * rr, z), (s, s, s * 1.5), seg=10))
    K.boolean(ob, cuts)
    core = S.ball('core', (0, 0, 0), (.088, .088, .066), seg=28, mat=m['ember'])
    nl = []
    for i in range(9):
        a = 2 * np.pi * (i + .5) / 9
        d = np.array([np.cos(a), np.sin(a), .12 * (-1) ** i])
        nl.append(S.nail('n', d * .092, d, .088, .015, .15, seed=20 + i, mat=m['iron']))
    ob = K.finish(ob)
    for o in [ob, core] + nl:
        S.place(o, c, (0, -9, 0))
    P.add('censer', [ob, core], 760, texel=1.2)
    P.add('spikes', nl, 420)
    return .52, .90


def warhammer(P, m):
    P.add('haft', K.displace(K.remesh(S.tube('h', [(0, 0, -.36), (-.003, 0, -.1), (.003, 0, .4), (0, 0, 1.04)], [(.019, .017), (.021, .019), (.022, .019), (.024, .020)], seg=16, sub=70, mat=m['wood']), .0048), .0016, 30, 3, 1), 300)
    c = .945
    bell = S.lathe('bell', [(.030, .102), (.066, .098), (.082, .070), (.088, .020), (.094, -.050), (.112, -.105), (.134, -.142), (.139, -.156)], 56, .002, 3, thick=.016)
    plug = S.lathe('plug', [(.10, -.05), (.112, -.118), (.085, -.128), (.03, -.130)], 40)
    fuse = K.fuse([bell, plug] + [S.tube('r', [(np.cos(a) * rr, np.sin(a) * rr, z) for a in np.linspace(0, 2 * np.pi, 28, endpoint=False)], w, seg=8, sub=70, closed=True) for rr, z, w in ((.085, .062, .008), (.092, -.036, .007), (.136, -.148, .010))], .0048, 'bell')
    K.boolean(fuse, S.box('crack', (.06, .115, -.12), (.010, .16, .15), (10, 0, 24), taper=2.4))
    K.dent(fuse, 9, (.03, .05), .12, 5)
    K.displace(fuse, .0014, 28, 3, 6)
    mg.set_mat(fuse, m['bronze'])
    S.place(fuse, (-.015, 0, c), (0, -90, 0))
    P.add('bell', K.finish(fuse), 900, texel=1.1)
    cl = [S.ball('clap', (.150, 0, c), (.036, .052, .052), seg=18), S.tube('st', [(.05, 0, c), (.15, 0, c)], .022, seg=10)]
    cl += [S.nail('back', (-.090, 0, c), (-1, 0, -.12), .19, .040, .05, seed=7), S.nail('top', (0, 0, 1.03), (0, 0, 1), .10, .028, .06, seed=8)]
    # iron straps hold the bell on the haft
    cl += [S.tube('sb', [(x * 1.0, np.cos(a) * r, c + np.sin(a) * r) for a in np.linspace(0, 2 * np.pi, 24, endpoint=False)], [(.017, .006)] * 24, seg=8, sub=60, closed=True, up=(1, 0, 0)) for x, r in ((-.045, .094),)]
    cl += [S.tube('lg', [(0, s * .024, .62), (0, s * .025, .80), (0, s * .060, .865)], [(.014, .005)] * 3, seg=8, sub=16, up=(0, 1, 0)) for s in (-1, 1)]
    cl += [S.tube('b', [(0, 0, z - w), (0, 0, z + w)], [(r, r * .9)] * 2, seg=14, sub=6) for z, w, r in ((-.352, .016, .027), (.62, .012, .030), (.80, .012, .031), (.16, .010, .026))]
    P.add('irons', K.finish(mg.set_mat(mg.util.join(cl, 'irons'), m['iron'])), 780)
    P.add('grip', S.tube('gr', [(0, 0, -.31), (0, 0, -.1), (0, 0, .12)], [(.0225, .0205), (.0245, .0225), (.0240, .022)], seg=14, sub=30, mat=m['leather']), 130)
    P.add('chain', S.chain('ch', np.vstack([spiral(.64, .77, 2.6, .030, 60)]), .030, .0058, seg=5, ring=10, mat=m['iron'], seed=9), 480, voxel=.006)
    return .80, 1.08


def falchion(P, m):
    bl = blade('blade', [.11, .16, .30, .50, .66, .77, .84, .885, .925], [-.024, -.026, -.029, -.026, -.020, -.014, -.004, .018, .050], [.024, .026, .033, .043, .058, .072, .078, .076, .058], [.010, .010, .0098, .009, .0085, .008, .0072, .006, .003],
               single=True, seed=13, notches=(2, 9), depth=(.004, .011), mat=m['blade'])
    K.boolean(bl, S.tube('hole', [(.006, -.05, .755), (.006, .05, .755)], .011, seg=14))
    P.add('blade', K.finish(bl), 760, texel=1.2)
    g = [S.tube('g', [(-.105, 0, .070), (-.05, 0, .098), (0, 0, .105), (.05, 0, .108), (.10, 0, .140)], [(.010, .010), (.013, .013), (.017, .019), (.013, .013), (.011, .011)], seg=10, sub=30), S.ball('g1', (-.108, 0, .066), .0165, seg=12), S.nail('g2', (.095, 0, .136), (1, 0, .6), .035, .015, seed=3),
         S.tube('pm', [(0, 0, -.285), (0, 0, -.30), (.020, 0, -.325), (.045, 0, -.315), (.048, 0, -.288), (.030, 0, -.272)], [.020, .017, .014, .012, .010, .006], seg=10, sub=30)]
    P.add('guard', K.finish(mg.set_mat(mg.util.join(g, 'guard'), m['iron'])), 460)
    P.add('grip', S.rope('rp', spiral(-.275, .088, 15, .0155, 260), .0085, 2, seg=5, mat=m['rope']), 520, voxel=.0052)
    # gallows ring in the back of the blade, with what is left of the rope
    rg = [S.tube('ring', [(-.012 + np.cos(a) * .026, np.sin(a) * .008, .745 + np.sin(a) * .026) for a in np.linspace(0, 2 * np.pi, 16, endpoint=False)], .0052, seg=8, sub=34, closed=True)]
    P.add('ring', K.finish(mg.set_mat(mg.util.join(rg, 'ring'), m['iron'])), 220)
    P.add('noose', K.fuse([S.rope('ns', [(-.036, 0, .742), (-.050, .004, .715), (-.056, .004, .67), (-.050, .0, .62)], .0085, 3, seg=6), S.ball('kn', (-.052, .003, .705), (.0145, .013, .020)), S.tube('fr', [(-.050, 0, .63), (-.052, .006, .585)], [.010, .003], seg=8), S.tube('fr', [(-.050, 0, .63), (-.040, -.006, .59)], [.008, .002], seg=8)], .003, 'noose', mat=m['rope']), 300)
    P.add('core', S.tube('co', [(0, 0, -.29), (0, 0, .10)], .0155, seg=10, sub=8, mat=m['leather']), 60, texel=.5)
    return .16, .92


KIT = dict(greatsword=greatsword, flail_censer=flail_censer, warhammer=warhammer, falchion=falchion)


def build(wid):
    S.reset()
    WORK.mkdir(parents=True, exist_ok=True)
    P = mg.Parts()
    base, tip = KIT[wid](P, mats())
    for p in P:
        if 'mg_edge' not in p['high'].data.attributes:
            K.finish(p['high'])
    name = f'weapon-{wid}'
    for f in WORK.glob(f'{name}_*.png'):
        f.unlink()
    split_bake(P, name, WORK, 1024, ao_samples=32, ao_dist=.12)
    bake_maps(name, WORK, 1024, ('color', 'orm', 'normal') + (('emissive',) if wid == 'flail_censer' else ()), ao_mul=.65, topdown=0)
    lo = baked_mesh(name, WORK)
    ends = []
    for n, z in (('Socket_Weapon_Base', base), ('Socket_Weapon_Tip', tip)):
        e = bpy.data.objects.new(n, None)
        bpy.context.scene.collection.objects.link(e)
        e.location = (0, 0, z)
        ends.append(e)
    (OUT / name).mkdir(parents=True, exist_ok=True)
    p = X.static([lo] + ends, OUT / name / f'{name}.glb')
    g = X.Glb(p)
    v = np.concatenate([g.acc(q['attributes']['POSITION']) for _, _, me in g.meshes() for q in me['primitives']])
    assert g.triangles() <= 3000, f'{wid}: {g.triangles()} triangles, budget 3000'
    assert len(g.j['materials']) == 1 and {'Socket_Weapon_Base', 'Socket_Weapon_Tip'} <= set(g.names)
    mg.log(wid, g.triangles(), 'triangles, y', v[:, 1].min().round(3), 'to', v[:, 1].max().round(3), 'x', v[:, 0].min().round(3), v[:, 0].max().round(3), p.stat().st_size, 'bytes')


def lineup():
    S.reset()
    obs = []
    for i, w in enumerate(KIT):
        old = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(OUT / f'weapon-{w}' / f'weapon-{w}.glb'))
        for o in set(bpy.data.objects) - old:
            if o.type == 'MESH':
                mg.util.bake_transform(o)
                obs.append(o)
    for i, o in enumerate(obs):                                          # flat on the floor, edge towards the camera, and one row upright
        S.place(o, ((i - 1.5) * .62, 0, .42), (0, 0, 0))
    V.sheet(obs, WORK.parent / 'weapons.png', with_game=False)
    for i, o in enumerate(obs):
        S.place(o, (-(i - 1.5) * .62, 0, -.42), (0, 0, 0))
        V.item_icon(o, WORK.parent / f'icon_{o.name}.png', 512, yaw=20, roll=40)


if __name__ == '__main__':
    a = mg.util.args()
    lineup() if a == ['sheet'] else [build(w) for w in (a or KIT)]
