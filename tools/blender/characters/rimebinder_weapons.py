"""Weapons of the Rimebinder: staff_rime, orb_umbral, scythe_choir. Grip at the origin, head +Z (glTF +Y), bell and cutting edge +X.

$BL tools/blender/characters/rimebinder_weapons.py                    # all three
$BL tools/blender/characters/rimebinder_weapons.py -- staff_rime      # one per job on a busy machine
$BL tools/blender/characters/rimebinder_weapons.py -- sheet           # lineup of the finished files
The staff reaches 1.02 m below the origin: that is the height of his fist when it stands on the ground (rimebinder_anim.BUTT).
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import mg  # noqa: E402
from mg import export as X, materials as M, noise, preview as V, scene as S, sculpt as K  # noqa: E402
from mg.util import co, unit  # noqa: E402

from penitent_lib import bake_maps, baked_mesh, paint, split_bake  # noqa: E402
from penitent_weapons import blade, spiral  # noqa: E402

WORK = mg.ROOT / 'artifacts/art/rimebinder/weapons'
OUT = mg.ROOT / 'public/assets/characters'
N0 = dict(grime_amount=0)


def mats():
    ice = dict(base='#b4ced8', dark='#7e9dab', light='#e2f2f7', tint='#98bccb', rough=.16, rough_var=.1, edge='#f2fbff', edge_amount=.6, dirt_amount=.1, streaks=0, bump=.1, **N0)
    return dict(
        bone=M.bone('bone', detail=2, base='#a7a598', dark='#787a74', light='#cbc9bb', tint='#7f8b90', tint_amount=.35, edge='#e4e2d4', edge_amount=.45, dirt='#33373a', dirt_amount=.85, **N0),
        wood=M.wood('wood', detail=2, base='#3f3d3b', dark='#262626', light='#5b5854', edge='#8f8f8a', edge_amount=.6, **N0),
        iron=M.rusted_iron('iron', detail=2.5, base='#43474a', dark='#26292c', light='#5d6164', tint='#4f443d', tint_amount=.3, edge='#b4bcbc', edge_amount=.85, metal=.7, rough=.55, patina='#4d4037', patina_amount=.25, **N0),
        steel=M.blackened_steel('steel', base='#7f8b90', dark='#4d565b', light='#a9b6bb', edge='#e2edf0', edge_amount=1.0, edge_lo=.2, edge_hi=.65, metal=.8, rough=.42, detail=2, patina_amount=.1, streaks=.3, **N0),
        bell=M.bronze('bell', detail=2.5, base='#7a7a69', dark='#4a4d46', light='#9b9c89', tint='#55645f', edge='#dcdfce', edge_amount=.7, patina='#567a78', patina_amount=.55, metal=.75, **N0),
        rope=M.linen('rope', base='#6b7173', dark='#43484a', light='#8f9596', edge='#b4bcbc', detail=2, **N0),
        leather=M.leather('leather', detail=2, base='#2c2d2f', dark='#1a1b1d', light='#46494c', edge='#7f898d', **N0),
        ice=M.smart('ice', None, emit='#9fd0e2', emit_strength=.45, **ice),
        glow=M.ember('glow', color='#bfe6f4', strength=2.6, base='#a9ccd8', dark='#83a9b8'),
        void=M.smart('void', None, base='#12151c', dark='#07080c', light='#232a38', tint='#1d1830', tint_amount=.5, rough=.22, rough_var=.15, edge_amount=.1, edge='#4d5b72', streaks=0, bump=.15, **N0))


def spike(p, d, L, w, mat):
    """A crystal: five sides, thickest a third of the way up."""
    p, d = np.asarray(p, float), unit(d)
    return S.tube('i', [p - d * .01, p + d * L * .3, p + d * L], [w * .75, w, w * .08], seg=5, sub=5, mat=mat)


def ring3(c, d, r, w, n=28, wob=0.0):
    d = unit(d)
    a = unit(np.cross(d, (0.1, 1, .05)))
    b = np.cross(d, a)
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    return S.tube('r', np.asarray(c, float) + np.outer(np.cos(t) * r * (1 + wob * np.sin(3 * t)), a) + np.outer(np.sin(t) * r * (1 + wob * np.cos(2 * t)), b), w, seg=8, sub=n * 2, closed=True)


def staff_rime(P, m):
    # four long bones on an iron core, knuckle on knuckle
    zs, rs, pts, q = [], [], [], S.rng(3)
    ends = [-.975, -.60, -.205, .165, .475]
    for a, b in zip(ends[:-1], ends[1:]):
        for f, r in ((.015, .021), (.06, .0255), (.13, .0205), (.30, .0155), (.55, .0145), (.75, .0165), (.88, .0225), (.95, .0265), (.99, .0205)):
            zs.append(a + (b - a) * f)
            rs.append((r * q.uniform(.94, 1.05), r * q.uniform(.80, .92)))
    zs = np.array(zs)
    pts = np.column_stack([.006 * np.sin(zs * 5.3 + 1), .005 * np.sin(zs * 4.1), zs])
    sh = K.fuse([S.tube('sh', pts, rs, seg=16, sub=150)], .0036, 'shaft', mat=m['bone'])
    K.displace(sh, .0016, 26, 3, 1, 'ridged', stretch=(1, 1, .25))
    K.chip(sh, 5, (.006, .012), .4, 4)
    mg.set_mat(sh, m['bone'])
    P.add('shaft', sh, 620, texel=1.1)
    la = [S.rope('l', spiral(z - .030, z + .030, 5, .0245, 90) + (.006 * np.sin(z * 5.3 + 1), .005 * np.sin(z * 4.1), 0), .0062, 2, seg=5, mat=m['rope']) for z in (-.60, .165)]
    P.add('lashing', la, 300, voxel=.005, texel=.8)
    P.add('grip', S.tube('g', [(.0, 0, -.135), (.001, 0, -.03), (.002, 0, .115)], [.0215, .0235, .0215], seg=14, sub=26, mat=m['leather']), 110, texel=.8)
    P.add('foot', K.finish(mg.set_mat(mg.util.join([S.nail('f', (0, 0, -.93), (0, 0, -1), .09, .030, 0, seed=2), S.tube('b', [(0, 0, -.965), (0, 0, -.90)], [.025, .0275], seg=12)], 'foot'), m['iron'])), 120, texel=.8)
    # crook: a coffin nail as long as an arm, bent over
    cr = S.tube('cr', [(0, 0, .38), (-.014, 0, .50), (-.058, .004, .60), (-.078, .004, .72), (-.050, .002, .830), (.026, 0, .885), (.108, .0, .862), (.158, 0, .796), (.166, 0, .752)],
                [(.020, .018), (.0185, .017), (.017, .016), (.0165, .0155), (.016, .015), (.0155, .015), (.0135, .0135), (.0095, .0095), (.003, .003)], seg=8, sub=60)
    fr = [cr, S.tube('b1', [(0, 0, .415), (0, 0, .48)], [(.0285, .027), (.0255, .024)], seg=12, sub=6), S.nail('n1', (.036, .004, .445), (-1, 0, .1), .080, .015, 0, seed=5), S.nail('n2', (-.098, -.004, .690), (.6, .1, .8), .135, .018, .1, seed=6), ring3((.064, 0, .858), (1, .2, -.3), .0215, .0058, 16)]
    P.add('crook', K.finish(mg.set_mat(K.displace(mg.util.join(fr, 'crook'), .0012, 40, 2, 7), m['iron'])), 520)
    # the bell, frozen on its way: it never swings
    bl = S.lathe('bell', [(.007, .0), (.034, -.005), (.053, -.024), (.061, -.066), (.067, -.120), (.083, -.172), (.110, -.212), (.117, -.226)], 44, .0020, 3, thick=.0135)
    K.boolean(bl, S.box('crack', (.072, .086, -.192), (.010, .12, .12), (8, 0, 24), taper=2.2))
    lp = [S.tube('ear', [(np.cos(a) * .021, 0, .012 + np.sin(a) * .023) for a in np.linspace(0, 2 * np.pi, 12, endpoint=False)], .0066, seg=7, sub=22, closed=True)] + [ring3((0, 0, z), (0, 0, 1), r, w, 26) for z, r, w in ((-.066, .0635, .0052), (-.200, .104, .0060))]
    bl = K.fuse([bl] + lp, .0044, 'bell')
    K.dent(bl, 5, (.025, .045), .10, 5)
    mg.set_mat(bl, m['bell'])
    paint(bl, m['ice'], lambda p, n: n[:, 2] + 1.3 * noise.fbm(p, 13, 3, 9) - np.clip((-.02 - p[:, 2]) / .09, 0, 1) * .8 > .46)
    at = np.array([.066, 0, .816])
    ic = [spike((0, 0, -.150), (.05, .02, -1), .180, .021, m['glow'])]
    for i, a in enumerate(np.linspace(0, 2 * np.pi, 11, endpoint=False)):
        ic.append(spike((np.cos(a) * .109, np.sin(a) * .109, -.210), (0, 0, -1), q.uniform(.030, .095), q.uniform(.0085, .0125), m['ice']))
    for o in [bl] + ic:
        S.place(o, at, (5, 7, 0))
    P.add('bell', K.finish(bl), 700, texel=1.15)
    # rime has grown out of the crook against the wind: the star at the end of the line
    st = [spike((-.044, 0, .846), (-.50, .1, 1), .100, .0165, m['ice']), spike((-.004, .004, .872), (-.10, -.12, 1), .130, .0190, m['glow']), spike((.036, 0, .884), (.35, .15, 1), .085, .0150, m['ice']), spike((-.066, 0, .800), (-1, -.15, .45), .080, .0140, m['ice']),
          spike((-.078, .0, .66), (-1, .3, -.15), .055, .0115, m['ice']), spike((.100, 0, .866), (.9, -.1, .8), .055, .0115, m['ice'])]
    P.add('rime', ic + st, 480, texel=.8)
    return .55, .98


def orb_umbral(P, m):
    P.add('grip', [S.tube('g', [(0, 0, -.075), (.001, 0, .0), (0, 0, .085)], [.0185, .0215, .0180], seg=12, sub=20, mat=m['leather']), S.rope('w', spiral(-.060, .070, 6, .0225, 110), .0052, 2, seg=5, mat=m['rope'])], 420, voxel=.0045)
    c = np.array([0, 0, .232])
    ir = [S.nail('pm', (0, 0, -.068), (0, 0, -1), .030, .034, 0, seed=3), S.lathe('cup', [(.016, .080), (.030, .092), (.046, .108), (.050, .118), (.040, .122), (.012, .112)], 22, .001, 4)]
    r = S.rng(5)
    for i in range(6):                                                   # six nails close like fingers round the dark
        a = np.radians(i * 60 + r.uniform(-9, 9))
        d = np.array([np.cos(a), np.sin(a), 0])
        k = r.uniform(.86, 1.1)
        ir.append(S.tube('n', [c + d * .030 + (0, 0, -.130), c + d * .083 + (0, 0, -.092), c + d * .122 + (0, 0, -.020), c + d * .116 * k + (0, 0, .055 * k), c + d * .076 * k + (0, 0, .110 * k)], [(.0105, .0085), (.0100, .008), (.0090, .0075), (.0070, .006), (.0018, .0018)], seg=6, sub=22))
        ir.append(S.ball('h', c + d * .034 + (0, 0, -.133), (.0135, .0135, .008), seg=8))
    P.add('claw', K.finish(mg.set_mat(mg.util.join(ir, 'claw'), m['iron'])), 900)
    ob = S.ball('orb', c, (.090, .090, .090), seg=30, mat=m['void'])
    K.remesh(ob, .006)
    K.displace(ob, .0055, 13, 3, 6, 'ridged')
    mg.set_mat(ob, m['void'])
    vein = []
    for i in range(7):                                                   # cracks through which the light of the eaten star comes
        d = unit(r.normal(0, 1, 3) + (0, 0, .5))
        q = [d]
        for _ in range(5):
            q.append(unit(q[-1] + r.normal(0, .26, 3) + (unit(np.cross(d, (.3, 1, .2))) * .30)))
        vein.append(S.tube('v', c + np.array(q) * .0905, [.0015, .0042, .0058, .0050, .0036, .0010], seg=5, sub=18, mat=m['glow']))
    P.add('orb', K.finish(ob), 420, texel=1.2)
    P.add('veins', vein, 330, texel=.8)
    # what is left of a star: a broken ring of ice standing round it
    co_, ax = [], unit((.35, -.25, 1))
    a0, b0 = unit(np.cross(ax, (0, 1, 0))), None
    b0 = np.cross(ax, a0)
    for i, t in enumerate(np.linspace(0, 2 * np.pi, 13, endpoint=False)):
        if i in (4, 5):
            continue
        d = np.cos(t) * a0 + np.sin(t) * b0
        co_.append(spike(c + d * .104, d + ax * r.uniform(-.2, .2), r.uniform(.035, .072), .0125, m['glow'] if i % 3 else m['ice']))
    co_ += [S.tube('hr', [c + (np.cos(t) * a0 + np.sin(t) * b0) * .106 for t in np.linspace(np.radians(172), np.radians(478), 26)], .0062, seg=6, sub=44, mat=m['glow'])]
    P.add('corona', co_, 560, texel=.8)
    return .06, .37


def scythe_choir(P, m):
    zs = np.linspace(-.63, 1.10, 12)
    pts = np.column_stack([.022 * np.sin((zs + .6) * 2.1), .004 * np.sin(zs * 5), zs])
    pts[:, 0] -= np.interp(0, zs, pts[:, 0])
    cx = lambda z: np.interp(z, zs, pts[:, 0])
    P.add('haft', K.displace(K.remesh(S.tube('h', pts, [(.0185 + .003 * np.sin(z * 9), .0175) for z in zs], seg=14, sub=90, mat=m['wood']), .0046), .0018, 24, 3, 1, 'ridged', stretch=(1, 1, .2)), 330)
    w = [S.rope('w', spiral(a, b, n, .0225, int(n * 16)) + np.outer(np.ones(int(n * 16)), (cx((a + b) / 2), 0, 0)), .0062, 2, seg=5, mat=m['rope']) for a, b, n in ((-.33, -.19, 7), (-.09, .11, 10))]
    P.add('wrap', w, 460, voxel=.005, texel=.8)
    ir = [S.nail('f', (cx(-.60), 0, -.60), (0, 0, -1), .08, .030, 0, seed=2)] + [S.tube('b', [(cx(z), 0, z - h), (cx(z), 0, z + h)], [r, r * .97], seg=12, sub=4) for z, h, r in ((-.60, .020, .024), (.93, .018, .025), (1.06, .045, .029))]
    ir += [S.nail('bk', (cx(1.06) + .02, 0, 1.065), (-1, .0, .22), .20, .026, .12, seed=4), S.nail('b2', (cx(1.0), .036, 1.03), (0, -1, 0), .075, .015, 0, seed=5), S.nail('b3', (cx(1.0), -.036, 1.085), (0, 1, 0), .075, .015, 0, seed=6)]
    P.add('irons', K.finish(mg.set_mat(mg.util.join(ir, 'irons'), m['iron'])), 420)
    # the blade was an organ: a row of slots, long to short, whistles when it falls
    L = .74
    bl = blade('blade', [0, .05, .16, .34, .52, .66, .74], [-.040, -.054, -.062, -.054, -.038, -.018, .003], [.038, .058, .076, .072, .052, .024, .007], [.0105, .0100, .0088, .0078, .0064, .0045, .0015], single=True, seed=13, notches=(3, 12), depth=(.004, .012), mat=m['steel'])
    K.boolean(bl, [S.box('sl', (-.014 + i * .0022, 0, .115 + i * .054), (.062 - i * .0048, .06, .0190)) for i in range(8)])
    mg.set_mat(bl, m['steel'])
    s = np.linspace(0, L, 200)
    ph = np.radians(np.interp(s, [0, .15, .45, L], [16, 8, -26, -62]))
    c = np.column_stack([np.cumsum(np.cos(ph)), np.cumsum(np.sin(ph))]) * (L / 199) + (cx(1.06) + .012, 1.055)

    def bend(p, n):
        i = np.clip(p[:, 2] / L, 0, 1)
        X_, Z_, F = (np.interp(i, s / L, v) for v in (c[:, 0], c[:, 1], ph))
        return np.column_stack([X_ + p[:, 0] * np.sin(F), p[:, 1], Z_ - p[:, 0] * np.cos(F)])
    S.deform(bl, bend)
    P.add('blade', K.finish(bl), 960, texel=1.2)
    # icicles under the socket and three choir bells on the back spike
    q = S.rng(7)
    ic = [spike((c[i, 0], q.uniform(-.004, .004), c[i, 1] + .042 * np.cos(ph[i])), (-np.sin(ph[i]) * .5 - .6, 0, 1), q.uniform(.030, .062), .0085, m['ice']) for i in (22, 44, 70, 100, 128)]
    ic += [spike((cx(1.0) + .02, 0, 1.02), (.5, .1, -1), .075, .0110, m['glow']), spike((cx(1.0) - .02, 0, 1.0), (-.3, 0, -1), .06, .0095, m['ice'])]
    P.add('ice', ic, 260, texel=.7)
    bs = []
    for i, (x, k) in enumerate(((-.070, .85), (-.115, 1.0), (-.155, .7))):
        t = np.array([cx(1.06) + x + .02, 0, 1.065 - x * .22 - .035])
        b = S.lathe('b', [(.004, 0), (.014, -.003), (.019, -.016), (.022, -.034), (.033, -.050), (.036, -.056)], 16, .001, i, thick=.006, mat=m['bell'])
        bs += [S.place(b, t, (6 * (-1) ** i, 5, 0), k) or b, S.tube('t', [t + (0, 0, -.004), t + (0, 0, .040)], .0040, seg=5, sub=3, mat=m['iron'])]
    P.add('bells', bs, 380)
    return .80, 1.16


KIT = dict(staff_rime=staff_rime, orb_umbral=orb_umbral, scythe_choir=scythe_choir)


def small_glow(name, work, size):
    """The glow map is black but for a few needles of ice: a quarter of the resolution, a sixteenth of the video memory."""
    f = work / f'{name}_emissive.png'
    im = bpy.data.images.load(str(f), check_existing=False)
    n, k = im.size[0], im.size[0] // size
    if k > 1:
        px = np.empty(n * n * 4, np.float32)
        im.pixels.foreach_get(px)
        px = px.reshape(size, k, size, k, 4).mean((1, 3))
        out = bpy.data.images.new('small', size, size, alpha=False)
        out.pixels.foreach_set(px.ravel())
        out.filepath_raw, out.file_format = str(f), 'PNG'
        out.save()
        bpy.data.images.remove(out)
    bpy.data.images.remove(im)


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
    split_bake(P, name, WORK, 1024, ao_samples=32, ao_dist=.10)
    bake_maps(name, WORK, 1024, ('color', 'orm', 'normal', 'emissive'), ao_mul=.65, topdown=0)
    small_glow(name, WORK, 256)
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
    size = np.ptp(v, axis=0)
    assert g.triangles() <= 3000, f'{wid}: {g.triangles()} triangles, budget 3000'
    assert len(g.j['materials']) == 1 and {'Socket_Weapon_Base', 'Socket_Weapon_Tip'} <= set(g.names)
    assert size.max() <= 3 and size[1] >= .7 * max(size[0], size[2]), f'{wid}: size {size}'
    mg.log(wid, g.triangles(), 'triangles, y', v[:, 1].min().round(3), 'to', v[:, 1].max().round(3), 'size', size.round(3), p.stat().st_size, 'bytes')


def lineup():
    S.reset()
    obs = []
    for w in KIT:
        old = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(OUT / f'weapon-{w}' / f'weapon-{w}.glb'))
        for o in set(bpy.data.objects) - old:
            if o.type == 'MESH':
                mg.util.bake_transform(o)
                obs.append(o)
    for o in obs:
        V.item_icon(o, WORK.parent / f'icon_{o.name}.png', 512, yaw=24, roll=28)
    for i, o in enumerate(obs):
        S.place(o, ((i - 1) * .75, 0, 1.02), (0, 0, 0))
    V.sheet(obs, WORK.parent / 'weapons.png', with_game=False)


if __name__ == '__main__':
    a = mg.util.args()
    lineup() if a == ['sheet'] else [build(w) for w in (a or KIT)]
