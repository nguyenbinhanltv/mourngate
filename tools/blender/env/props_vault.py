"""The second set of halls: charnel house, cistern, chandlery. See props_lib.py for the frame; these go to public/assets/env/vault.glb."""
from props_lib import *  # noqa: F401, F403
from props_organic import long_bone, strewn, knuckles

Mats.TABLE.update(
    drowned=('stone_drowned', dict(metal=0, grime_amount=.5, grime_z=(0, 1.1), streaks=.6)),
    wet=('stone_wet', dict(base='#3f4745', dark='#272d2b', light='#5f6865', metal=0, grime_amount=.4, grime_z=(0, .6))),
    lime=('stone_crypt', {**STONE, 'base': '#98968a', 'dark': '#737267', 'light': '#b6b4a7', 'edge': '#c8c6b8', 'streaks': .6, 'grime_amount': 0, 'tint': '#6f7a6c'}),
    water=('stone_wet', dict(base='#16221f', dark='#0c1513', light='#26352f', rough=.1, rough_var=.08, edge='#26352f', edge_amount=0, tint='#1c2a20', tint_amount=.4, grime_amount=0, pattern=None, streaks=0, bump=.05)),
    brick=('stone_crypt', {**STONE, 'base': '#6a5344', 'dark': '#45362d', 'light': '#876b57', 'edge': '#a58a72', 'tint': '#40332b', 'tint_amount': .4, 'streaks': .2}),
    tin=('blackened_steel', dict(metal=.5, base='#6c6e6b', dark='#474a49', light='#888a85', detail=2, grime_amount=.1)),
    tallow=('wax', dict(base='#b8a678', dark='#84714b', light='#d0c196', edge='#e3d8b2', grime_amount=.08, detail=1.5)),
)


# --- many of one kind ------------------------------------------------------------------------------------------------
def many(protos, poses, mat=None, name='many'):
    """One mesh out of copies. poses = (prototype, place, turn in degrees XYZ, size). The prototypes are consumed."""
    from mathutils import Euler
    src = []
    for o in protos:
        apply_mods(o)
        me = o.data
        li, lt = np.empty(len(me.loops), np.int32), np.empty(len(me.polygons), np.int32)
        me.loops.foreach_get('vertex_index', li)
        me.polygons.foreach_get('loop_total', lt)
        src.append((co(o).copy(), li, lt))
    V_, L_, T_, n = [], [], [], 0
    for i, at, turn, size in poses:
        v, li, lt = src[i % len(src)]
        R = np.array(Euler([math.radians(a) for a in turn]).to_matrix())
        V_.append(v * size @ R.T + np.asarray(at, float))
        L_.append(li + n)
        T_.append(lt)
        n += len(v)
    v, li, lt = np.concatenate(V_), np.concatenate(L_), np.concatenate(T_)
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(v))
    me.loops.add(len(li))
    me.polygons.add(len(lt))
    me.vertices.foreach_set('co', v.astype(np.float32).ravel())
    me.loops.foreach_set('vertex_index', li.astype(np.int32))
    me.polygons.foreach_set('loop_start', (np.cumsum(lt) - lt).astype(np.int32))
    me.update(calc_edges=True)
    me.polygons.foreach_set('use_smooth', [True] * len(lt))
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if mat:
        me.materials.append(mat)
    remove(protos)
    return o


def skulls(n=4):
    """Prototypes of 0.21 m, facing -Y: with and without a jaw, the last ones broken."""
    out = []
    for i in range(n):
        o = S.skull('p', (0, 0, 0), .21, jaw=i % 3 == 0, seed=i + 1)
        if i == n - 1:
            K.cut(o, (.03, 0, .055), (.5, .1, 1))
        K.remesh(o, .0088)
        out.append(o)
    return out


def bone_ends(n=5, deep=.13):
    """Thigh bones seen from their ends, as they lie in a stacked wall: the two knuckles point to -Y."""
    out = []
    for i in range(n):
        q = S.rng(60 + i)
        r = q.uniform(.026, .033)
        a = q.uniform(0, math.pi)
        s = np.array([math.cos(a), 0, math.sin(a)]) * r * .78
        out.append(K.fuse([S.ball('a', s, (r * 1.02, r * 1.3, r), seg=12), S.ball('b', -s, (r * .92, r * 1.15, r * .95), seg=12), S.tube('t', [(0, 0, 0), (0, deep, 0)], r * .8, seg=8, sub=4)], .0085, 'end', 1))
    return out


# --- charnel house ---------------------------------------------------------------------------------------------------
@piece('bone_wall', 'vault', 8, stretch=.2)
def bone_wall(k):
    """The monks ran out of ground: thigh bones laid up like masonry, a course of skulls in every ell."""
    q = S.rng(3)
    rows = (.60, 1.27, 1.94)
    at = []
    for i, z in enumerate(rows):
        n = 14
        for j in range(n):
            if (i, j) in ((1, 9), (2, 3)):                                # somebody came for these
                continue
            at.append((int(q.integers(0, 4)), ((j - (n - 1) / 2) * .204 + q.normal(0, .006), -.235 + q.normal(0, .010), z + q.normal(0, .007)), (q.normal(-4, 5), q.normal(0, 4), q.normal(0, 9)), q.uniform(.95, 1.05)))
    sk = many(skulls(), at, m.bone_lt, 'skulls')
    at, z, row = [], .30, 0
    while z < 2.32:
        if min(abs(z - r) for r in rows) > .135:
            for j in range(33):
                x = -1.43 + (j + .5 * (row % 2)) * .088
                if x < 1.45 and q.random() > .035:
                    at.append((int(q.integers(0, 5)), (x + q.normal(0, .007), -.275 + q.normal(0, .016), z + q.normal(0, .006)), (q.normal(0, 7), q.uniform(0, 360), q.normal(0, 7)), q.uniform(.9, 1.15)))
            z += .074
        else:
            z += .01
        row += 1
    en = many(bone_ends(), at, m.bone, 'ends')
    core = S.box('core', (0, -.10, 1.29), (2.90, .20, 2.12), mat=m.void)
    k.add('face', [core, sk, en], 2650, voxel=.026, twin=True, cage=.05, sharp=None)
    k.add('foot', [block((-.98, 0, 0), (1.02, .69, .25), (0, 0, .6), 11, mat=m.stone_dk), block((.05, 0, 0), (1.00, .66, .25), (0, 0, -.5), 12, mat=m.stone), block((1.02, 0, 0), (.93, .69, .25), (0, 0, .4), 13, mat=m.stone_dk)], 520)
    k.add('coping', [block((-.84, 0, 2.33), (1.32, .69, .18), (.8, .5, .5), 21, mat=m.stone), block((.42, -.01, 2.33), (1.14, .66, .17), (-.6, -.9, -1.2), 22, mat=m.stone_lt), block((1.26, .02, 2.32), (.46, .62, .18), (1, 2.5, 3), 23, mat=m.stone)], 620)
    c = Candles(k)
    for i, (x, y, r, h) in enumerate(((-.62, -.12, .034, .085), (-.52, -.04, .028, .05), (-.70, .02, .026, .035), (.70, .08, .030, .06))):
        c.add((x, y, 2.505), r, h, i + 3, lit=False)
    c.pool((-.60, -.06, 2.505), .15, 4, h=.018)
    c.wax.append(S.wax_drips('run', [(-.60, -.350, 2.49), (-.52, -.352, 2.49), (-.68, -.350, 2.49)], (.16, .42), (.011, .017), 5))
    c.finish(tris=260, vx=.0075, mat=m.wax_dk)
    k.add('nails', [S.nail('n', (x, -.40, z), (0, 1, .1), .16, .030, seed=i, mat=m.iron) for i, (x, z) in enumerate(((-1.22, 1.60), (.30, .93), (1.12, 2.24)))], 90, sharp=None)


@piece('bone_pillar', 'vault', 7, stretch=.2)
def bone_pillar(k):
    """A pillar cased in the brothers: thigh bones on end, held by iron hoops, and a ring of skulls over every course."""
    q = S.rng(5)
    at, sk, cap = [], [], []
    for b in range(5):
        z = .37 + b * .62
        n = 13
        for j in range(n):
            a = -math.pi / 2 + (j + .5) / n * math.pi
            R = .425 + q.normal(0, .005)
            at.append((j % 3, (math.cos(a) * R, math.sin(a) * R, z + q.normal(0, .006)), (q.normal(0, 1.5), q.normal(0, 1.5), q.uniform(0, 360)), q.uniform(.97, 1.03)))
        for j in range(6):
            a = -math.pi / 2 + (j + .5 * (1 + .6 * (b % 2))) / 6 * math.pi
            if (b, j) == (2, 2):
                continue
            sk.append((int(q.integers(0, 4)), (math.cos(a) * .395, math.sin(a) * .395, z + .515), (q.normal(-4, 4), q.normal(0, 4), math.degrees(a) + 90 + q.normal(0, 6)), q.uniform(.93, 1.0)))
    for j in range(8):                                                   # they carry the capital
        a = -math.pi / 2 + (j + .5) / 8 * math.pi
        cap.append((int(q.integers(0, 4)), (math.cos(a) * .475, math.sin(a) * .475, 3.595), (-16, 0, math.degrees(a) + 90), 1.0))
    shaft = [K.fuse(long_bone((0, 0, .012), (0, 0, .408), r, i), .007, 'b', 1) for i, r in enumerate((.0235, .026, .0245))]
    bones = many(shaft, at, m.bone, 'bones')
    heads = many(skulls(), sk + cap, m.bone_lt, 'heads')
    core = S.lathe('core', [(.395, .30), (.395, 3.4), (.44, 3.72)], 26, smooth_profile=False, mat=m.void)
    K.cut(core, (0, 0, 0), (-1, 0, 0))
    k.add('face', [bones, heads, core], 2750, voxel=.022, twin=True, cage=.045, sharp=None)
    k.add('hoops', [hoop(.463, .37 + b * .62 + z, .034, .012, seg=30, wob=.004, seed=b, mat=m.iron_dk) for b in range(5) for z in ((.13, .30) if b % 2 == 0 else (.21,))], 720, sharp=None, texel=.5)
    foot = fused([S.box('a', (0, 0, .11), (1.28, 1.28, .22), mat=m.stone_dk), S.box('b', (0, 0, .28), (1.08, 1.08, .16), taper=.9)], .016, 3, .8, .7, 40, 'foot')
    k.add('foot', foot, 420)
    top = fused([S.box('a', (0, 0, 3.80), (1.04, 1.04, .20), taper=1.12, mat=m.stone), S.box('b', (0, 0, 4.045), (1.28, 1.28, .31))], .016, 7, .8, .7, 50, 'top')
    k.add('top', top, 460)


@piece('bier_skulls', 'vault', 7, stretch=.25)
def bier_skulls(k):
    """A bier that carries a whole choir: skulls stacked as they stood, candles on the last row."""
    q = S.rng(7)
    at = []
    for lay_, (nx, ny) in enumerate(((10, 4), (9, 3), (7, 2), (4, 1))):
        for i in range(nx):
            for j in range(ny):
                x, y = (i - (nx - 1) / 2) * .200, (j - (ny - 1) / 2) * .195
                front = j < ny / 2
                yaw = 0 if front else 180
                if i in (0, nx - 1) and 0 < j < ny - 1:
                    yaw = -90 if i == 0 else 90
                if 0 < i < nx - 1 and 0 < j < ny - 1:                     # nobody sees him
                    continue
                at.append((int(q.integers(0, 4)), (x + q.normal(0, .010), y + q.normal(0, .009), .755 + lay_ * .158 + q.normal(0, .005)), (q.normal(-3, 6), q.normal(0, 6), yaw + q.normal(0, 13)), q.uniform(.93, 1.04)))
    at += [(1, (1.02, -.40, .73), (70, 10, 40), .97), (2, (-1.06, -.22, .745), (8, 0, -62), .98)]
    k.add('skulls', many(skulls(), at, m.bone_lt), 2000, voxel=.017, sharp=None, texel=1.15)
    wd = [board((-1.12, y, .635), (1.12, y, .635), .255, .05, seed=i, dark=True, vx=.014) for i, y in enumerate((-.38, -.13, .12, .37))]
    wd += [beam((x, y, 0), (x * .96, y * .93, .62), .11, 9 + i, dark=True) for i, (x, y) in enumerate(((-.92, -.42), (.92, -.42), (.92, .42), (-.92, .42)))]
    wd += [beam((-.92, y, .24), (.92, y, .24), (.08, .07), 20 + i, dark=True) for i, y in enumerate((-.42, .42))]
    k.add('wood', wd, 620)
    dr = [S.cloth(f'd{s}', [[(-.78, s * .505, .672), (0, s * .512, .674), (.74, s * .505, .672)], [(-.80, s * .535, .52), (0, s * .540, .50), (.76, s * .535, .52)], [(-.82, s * .550, .20), (.02, s * .550, .15), (.78, s * .550, .26)]], res=(84, 34), folds=8, fold_amp=.022, torn=.16, rips=4, thick=.012, seed=4 + s, mat=m.ox_worn) for s in (-1, 1)]
    dr.append(S.box('lay', (-.02, 0, .667), (1.55, 1.01, .014), mat=m.ox_worn))
    k.add('cloth', dr, 460, sharp=None, cage=.03)
    c = Candles(k)
    for i, (x, r, h) in enumerate(((-.22, .030, .15), (.02, .034, .20), (.25, .028, .11))):
        c.add((x, .01, 1.325), r, h, i + 11, drips=7, long=(.05, .16))
        c.pool((x, .01, 1.322), .070, i + 2, h=.016)
    c.finish(tris=420, vx=.0062)


@piece('skull_heap', 'vault', 5, stretch=.4)
def skull_heap(k):
    """What rolled down when a course gave way."""
    q = S.rng(12)
    at = []
    for z, n, R in ((.085, 15, .46), (.075, 6, .22), (.215, 8, .25), (.335, 3, .09)):
        for i in range(n):
            a = i / n * 2 * math.pi + q.normal(0, .18) + z * 9
            d = R * q.uniform(.86, 1.12)
            at.append((int(q.integers(0, 4)), (math.cos(a) * d * 1.28, math.sin(a) * d * .9, z), (q.normal(0, 26), q.normal(0, 26), q.uniform(0, 360)), q.uniform(.90, 1.05)))
    k.add('skulls', many(skulls(), at, m.bone_lt), 1450, voxel=.017, sharp=None, texel=1.1)
    lb = strewn(((.48, -.30, 24, .38, .020, .03), (-.50, .26, 70, .40, .021, .03), (-.34, -.38, -18, .36, .020, .03), (.14, .42, 8, .34, .019, .03), (.56, .22, 118, .30, .018, .03), (-.08, -.36, 52, .33, .019, .12)), 3)
    lb += knuckles(((.3, .3, .3), (-.3, -.1, .35)), 5, 10)
    k.add('long', K.fuse(lb, .0070, 'long', 1, m.bone), 560, sharp=None)


# --- cistern ---------------------------------------------------------------------------------------------------------
@piece('cistern_pillar', 'vault', 7, stretch=.2)
def cistern_pillar(k):
    """Stood in the water for an age: black and eaten below the old water line, a white rim of lime on it, dry stone above."""
    sh = []
    q = S.rng(8)
    z = .42
    for i, h in enumerate((.74, .70, .76, .68)):                          # drums, not quite in line
        sh.append(S.lathe('d', [(.02, z), (.470, z), (.485, z + .03), (.480 - .006 * i, z + h - .03), (.462, z + h), (.02, z + h)], 40, .006, i, smooth_profile=False, loc=(q.normal(0, .007), q.normal(0, .007), 0), rot=(0, 0, 40 * i), mat=m.stone))
        z += h + .004
    sh.append(S.lathe('c', [(.02, z - .01), (.47, z - .01), (.54, z + .05), (.50, z + .10), (.52, z + .20), (.62, z + .48), (.66, z + .62), (.02, z + .62)], 40, .006, 9, smooth_profile=False))
    o = fused(sh, .0165, 5, .8, .7, 90, 'shaft', m.stone)

    def eaten(p, n):                                                     # the water took the lowest metre
        t = np.clip(1 - (p[:, 2] - .35) / .95, 0, 1) * (p[:, 2] < 1.3)
        return p - n * (t * (.016 + .03 * np.clip(noise.fbm(p, 5, 3, 4) + .2, 0, 1)))[:, None]
    S.deform(o, eaten)

    def line(c):
        return 1.20 + .05 * noise.fbm(c, 2.2, 2, 3) * 2
    paint(o, m.drowned, lambda c, n: c[:, 2] < line(c))
    paint(o, m.lime, lambda c, n: np.abs(c[:, 2] - line(c) - .05) < .045 + .05 * np.clip(noise.fbm(c, 7, 2, 8), 0, 1))
    k.add('shaft', o, 2600, texel=1.1)
    foot = fused([S.lathe('a', [(.02, 0), (.735, 0), (.735, .20), (.68, .25), (.02, .25)], 8, smooth_profile=False, rot=(0, 0, 22.5), mat=m.drowned), S.lathe('b', [(.02, .2), (.60, .2), (.62, .30), (.53, .43), (.02, .43)], 32, smooth_profile=False)], .0165, 3, 1, .7, 60, 'foot', m.drowned)
    k.add('foot', foot, 760)
    ab = fused([S.box('a', (0, 0, 4.06), (1.20, 1.20, .16), taper=1.1, mat=m.stone), S.box('b', (0, 0, 4.36), (1.38, 1.38, .46))], .0185, 6, 1, .8, 70, 'abacus')
    k.add('abacus', ab, 560)
    k.add('band', [hoop(.505, 2.02, .075, .018, seg=36, wob=.006, seed=3, mat=m.iron), S.place(S.tube('ring', [(math.cos(a) * .10, 0, math.sin(a) * .10) for a in np.linspace(0, 6.28, 14, endpoint=False)], .016, seg=6, sub=14, closed=True, mat=m.iron), (0, -.545, 1.93), (14, 0, 0))], 330, texel=.6, sharp=None)
    k.add('chain', S.chain('c', [(.0, -.56, 1.84), (.01, -.60, 1.45), (.0, -.61, 1.10), (.03, -.63, .70)], .09, .016, ring=8, seg=5, mat=m.iron), 420, texel=.5, sharp=None)
    k.add('weed', [S.cloth('w', [[(math.cos(a - w) * .50, math.sin(a - w) * .50, 1.20), (math.cos(a + w) * .50, math.sin(a + w) * .50, 1.20)], [(math.cos(a - w) * .53, math.sin(a - w) * .53, .95), (math.cos(a + w) * .53, math.sin(a + w) * .53, .95)], [(math.cos(a - w * .7) * .52, math.sin(a - w * .7) * .52, 1.20 - L), (math.cos(a + w * .7) * .52, math.sin(a + w * .7) * .52, 1.20 - L)]], res=(24, 20), folds=3, fold_amp=.010, torn=.3, rips=2, thick=.010, seed=i, mat=m.bark) for i, (a, w, L) in enumerate(((-2.1, .16, .55), (-.9, .12, .42), (.6, .14, .5), (2.5, .15, .46)))], 260, texel=.5, sharp=None, cage=.03)


@piece('bell_wheel', 'vault', 8, stretch=.25)
def bell_wheel(k):
    """The wheel that lifted the water: its buckets are bells, and every turn of it was an office."""
    Z, R = 1.62, 1.20
    wd = []
    for s in (-1, 1):
        y = s * .25
        wd.append(hoop(R, 0, .070, .125, loc=(0, y, Z), seg=40, wob=.006, seed=3 + s, mat=m.woodx, rot=(90, 0, 0)))
        for i in range(4):
            a = i * math.pi / 4 + .18
            d = np.array([math.cos(a), 0, math.sin(a)]) * (R - .02)
            wd.append(board((-d[0], y + s * .004 * i, Z - d[2]), (d[0], y + s * .004 * i, Z + d[2]), .085, .050, up=(0, 1, 0), seed=i + 5 * s + 9, vx=.014, dark=i % 2 == 0))
    k.add('wheel', wd, 1750)
    hub = [S.tube('hub', [(0, -.30, Z), (0, .30, Z)], .145, seg=12, sub=8, mat=m.woody), S.tube('ax', [(0, -.58, Z), (0, .58, Z)], .050, seg=10, sub=8, mat=m.iron_dk)]
    hub += [hoop(.155, y, .045, .014, loc=(0, 0, Z), rot=(90, 0, 0), seg=20, seed=i, mat=m.iron) for i, y in enumerate((-.25, .25))]
    k.add('hub', hub, 330)
    prof = [(.018, 0), (.050, -.006), (.082, -.040), (.096, -.11), (.118, -.19), (.155, -.245), (.148, -.252), (.108, -.19), (.001, -.11)]
    bells, rods = [], []
    for i in range(10):
        a = i * 2 * math.pi / 10 + .05
        x, z = math.cos(a) * R, Z + math.sin(a) * R
        rods.append(S.tube('r', [(x, -.33, z), (x, .33, z)], .020, seg=7, sub=4, mat=m.iron))
        if i == 3:                                                       # fell; the chain of it still hangs
            rods.append(S.chain('lost', [(x, 0, z), (x + .02, 0, z - .28)], .05, .010, ring=8, seg=5, mat=m.iron))
            continue
        b = S.lathe('b', prof, 30, .003, i, mat=m.bronze)
        K.remesh(b, .008)
        K.dent(b, 5, (.02, .06), .14, i)
        bells += [S.place(b, (x, 0, z - .035), (7 * math.sin(i * 2.1), 5 * math.cos(i * 1.7), 40 * i))]
        rods.append(S.tube('l', [(x, 0, z + .01), (x, 0, z - .05)], .024, seg=7, sub=4, mat=m.iron))
    k.add('bells', bells, 1750, sharp=None, texel=1.1)
    k.add('rods', rods, 620, sharp=None, texel=.5)
    fr = []
    for s in (-1, 1):
        y = s * .50
        fr += [beam((-.78, y * 1.08, 0), (-.05, y, Z + .10), (.13, .11), 3 + s, dark=True, up=(0, 1, 0)), beam((.78, y * 1.08, 0), (.05, y, Z + .10), (.13, .11), 7 + s, dark=True, up=(0, 1, 0)), beam((-.62, y * 1.05, .46), (.62, y * 1.05, .42), (.09, .08), 11 + s, dark=True, up=(0, 1, 0)),
               S.place(S.box('bear', (0, 0, 0), (.26, .15, .20), mat=m.iron_dk), (0, y, Z))]
    fr += [beam((x, -.56, .07), (x, .56, .07), (.15, .13), 20 + i, dark=True, up=(0, 0, 1)) for i, x in enumerate((-.80, .80))]
    k.add('frame', fr, 900)


@piece('sluice', 'vault', 5, stretch=.25)
def sluice(k):
    """A gate between two basins, stuck half open. What came through it is ice."""
    st = [block((-.72, 0, 0), (.36, .64, .92), (0, 0, 1), 1, mat=m.wet), block((-.72, .01, .90), (.35, .62, .84), (0, .5, -1), 2, mat=m.stone), block((.72, 0, 0), (.36, .64, 1.02), (0, 0, -1), 3, mat=m.wet), block((.72, 0, 1.0), (.35, .61, .74), (0, -.5, 1), 4, mat=m.stone), block((0, 0, 0), (1.10, .58, .13), (0, 0, 0), 5, mat=m.wet), block((0, 0, 1.70), (1.80, .66, .26), (0, .6, 0), 6, mat=m.stone_dk, chips=20)]
    k.add('stone', st, 1350)
    k.add('dark', S.box('v', (0, .06, .90), (1.10, .10, 1.60), mat=m.void), 24, texel=.3)
    gate = [board((-.44 + i * .22, -.06, .46 + .02 * (i % 2)), (-.44 + i * .22, -.06, 1.72), .205, .060, up=(0, -1, 0), seed=i, vx=.012, ends=(.06 if i != 2 else .16, 0), dark=i % 2 == 1) for i in range(5)]
    k.add('gate', gate, 420, texel=1.1)
    ir = [board((-.55, -.105, z), (.55, -.105, z + .01), .075, .018, up=(0, -1, 0), seed=9 + i, mat=m.iron, wear=0) for i, z in enumerate((.72, 1.40))]
    ir += [S.nail('n', (x, -.128, z), (0, 1, 0), .06, .030, seed=i, mat=m.iron) for i, (x, z) in enumerate([(x, z) for z in (.725, 1.405) for x in (-.44, -.22, 0, .22, .44)])]
    ir += [bar([(0, -.06, 1.60), (0, -.04, 2.17)], .034, 4, seg=9, twist=0, mat=m.iron_dk), S.place(S.tube('w', [(math.cos(a) * .25, math.sin(a) * .25, 0) for a in np.linspace(0, 6.28, 22, endpoint=False)], .021, seg=7, sub=26, closed=True, mat=m.iron), (0, -.045, 2.12), (7, 4, 0))]
    ir += [bar([(0, -.045, 2.13), (math.cos(a) * .25, -.045 + math.sin(a) * .25, 2.12)], .015, i, mat=m.iron) for i, a in enumerate((.4, 1.97, 3.54, 5.11))]
    ir += [hoop(.062, 1.985, .05, .020, loc=(0, -.05, 0), seg=14, seed=2, mat=m.iron_dk)]
    k.add('iron', ir, 900, sharp=None)
    r = S.rng(4)
    tg = [S.tube('t', [(.05, .02, .32), (.04, -.12, .29), (.0, -.20, .18), (.02, -.235, .06), (.0, -.24, .0)], [(.13, .46), (.08, .44), (.055, .40), (.05, .42), (.05, .46)], seg=18, sub=22, up=(1, 0, 0))]
    tg += [S.tube('i', [(x, -.10, .50), (x + r.normal(0, .01), -.11, .50 - r.uniform(.10, .24))], [.024, .004], seg=7, sub=6) for x in np.linspace(-.46, .46, 9)]
    tg = K.fuse(tg, .011, 'ice', 1, m.ice)
    K.displace(tg, .016, 11, 2, 4)
    k.add('ice', tg, 520, sharp=None)


@piece('water_basin', 'vault', 5, stretch=.2)
def water_basin(k):
    """The font of the lower church, still full. Everybody who passed left a nail on its rim."""
    o = S.lathe('b', [(.02, 0), (.56, 0), (.56, .10), (.50, .15), (.36, .22), (.32, .34), (.38, .44), (.62, .56), (.80, .72), (.835, .86), (.85, .88), (.85, .99), (.70, .99), (.69, .84), (.55, .80), (.02, .80)], 44, .006, 3, smooth_profile=False, mat=m.stone)
    for i in range(8):                                                   # eight shallow arches around the bowl
        a = i * math.pi / 4 + .2
        K.boolean(o, [S.ball('c', (math.cos(a) * .87, math.sin(a) * .87, .69), (.05, .17, .13), (0, -28, math.degrees(a)), 16)])
    o = fused([o], .0125, 4, .9, .6, 70, 'bowl')
    paint(o, m.wet, lambda c, n: (c[:, 2] < .16 + .05 * noise.fbm(c, 5, 2, 2)) | ((np.hypot(c[:, 0], c[:, 1]) < .705) & (c[:, 2] > .75)))
    paint(o, m.lime, lambda c, n: (np.hypot(c[:, 0], c[:, 1]) > .5) & (n[:, 2] < .6) & (noise.fbm(c * (3, 3, .5), 3, 2, 9) > .24) & (c[:, 2] > .5))
    k.add('bowl', o, 2000)
    w = S.lathe('w', [(.001, .86), (.715, .86), (.715, .905), (.35, .908), (.001, .908)], 40, mat=m.water)   # thick enough for the remesh, the bowl hides its foot
    K.remesh(w, .016)
    k.add('water', w, 90, texel=.8)
    nails = [S.nail('n', (math.cos(a) * .775 + .01 * (i % 3), math.sin(a) * .775, 1.002 + .004 * (i % 2)), (-math.sin(a + t), math.cos(a + t), 0), .13, .022, seed=i, mat=m.iron) for i, (a, t) in enumerate(((-2.2, .2), (-1.95, .5), (-1.72, -.3), (-1.3, .9), (-.6, .1), (.3, -.5), (.9, .3), (2.2, .2), (2.5, -.4)))]
    k.add('nails', nails, 340, sharp=None, texel=.8)
    c = Candles(k)
    for i, (a, r, h) in enumerate(((-2.75, .036, .06), (-2.95, .030, .035), (.02, .034, .05))):
        c.add((math.cos(a) * .775, math.sin(a) * .775, .99), r, h * .6, i + 2, lit=False, long=(.10, .38))
    c.finish(tris=330, vx=.007, mat=m.wax_dk)
    k.add('chain', S.chain('c', [(.62, -.50, .99), (.66, -.57, .92), (.66, -.60, .60), (.60, -.56, .30), (.56, -.60, .02), (.40, -.68, .015)], .065, .011, ring=8, seg=5, mat=m.iron), 430, texel=.5, sharp=None)


# --- chandlery -------------------------------------------------------------------------------------------------------
@piece('wax_vat', 'vault', 7, stretch=.25)
def wax_vat(k):
    """The great vat on its hearth. The fire is still fed, and nobody has said by whom."""
    q = S.rng(9)
    st = []
    for c_, (R, z, h, n) in enumerate(((.70, 0, .25, 11), (.685, .245, .22, 10))):
        for i in range(n):
            a = (i + .5 * c_ + .5) / n * 2 * math.pi - math.pi / 2
            if abs(math.atan2(math.sin(a + math.pi / 2), math.cos(a + math.pi / 2))) < (.36 if c_ == 0 else .30):      # the mouth of the hearth looks forward
                continue
            st.append(block((math.cos(a) * R, math.sin(a) * R, z), (.27, 2 * math.pi * R / n * .95, h), (0, 0, math.degrees(a)), 100 + i + 30 * c_, vx=.017, mat=(m.brick, m.stone_dk, m.brick)[i % 3]))
    st.append(block((0, -.70, .40), (.62, .26, .12), (0, 0, 0), 190, vx=.015, mat=m.stone_dk))
    k.add('hearth', st, 1150, voxel=.028)
    k.add('soot', S.lathe('s', [(.60, 0), (.60, .46), (.56, .46)], 24, smooth_profile=False, mat=m.coal), 90, texel=.4)
    bed = [S.ball('e', (0, -.44, .05), (.30, .26, .06), seg=18, mat=m.ember)]
    bed += [S.place(S.ball('c', (0, 0, 0), (.052, .044, .036), seg=10, mat=m.coal if i % 4 else m.ember), (q.normal(0, .13), -.52 + q.normal(0, .09), .095 + q.uniform(0, .03)), (q.uniform(-30, 30), q.uniform(-30, 30), q.uniform(0, 360))) for i in range(34)]
    bed += [S.tube('log', [(-.20, -.80, .07), (.06, -.46, .13)], [.045, .050], seg=8, sub=6, mat=m.coal), S.tube('log', [(.20, -.76, .06), (-.04, -.42, .14)], [.040, .045], seg=8, sub=6, mat=m.coal)]
    k.add('fire', bed, 300, sharp=None, cage=.05, voxel=.03)
    v = S.lathe('v', [(.30, .47), (.52, .52), (.645, .68), (.685, .92), (.675, 1.14), (.735, 1.235), (.765, 1.25)], 56, .008, 4, thick=.030, mat=m.iron_dk)
    rough(v, .0125, .004, 8, 4, 16)
    k.add('vat', v, 1000)
    hn = [hoop(.700, .90, .060, .018, seg=40, wob=.005, seed=2, mat=m.iron)]
    for s in (-1, 1):
        hn.append(bar([(s * .68, -.11, .96), (s * .82, -.10, 1.00), (s * .84, 0, 1.01), (s * .82, .10, 1.00), (s * .68, .11, .96)], .022, 3 + s, sub=18, mat=m.iron))
    k.add('handles', hn, 300, sharp=None)
    c = Candles(k)
    top = S.lathe('wax', [(.001, 1.11), (.690, 1.11), (.690, 1.165), (.40, 1.180), (.001, 1.176)], 44, .004, 5)
    K.remesh(top, .014)
    K.displace(top, .012, 5, 2, 8)
    c.wax.append(top)
    lip = [(a, L) for a, L in ((-2.35, .42), (-2.1, .25), (-1.9, .55), (-.9, .30), (-.65, .48), (.5, .32), (1.9, .40), (2.6, .28))]
    for i, (a, L) in enumerate(lip):                                     # it boiled over more than once
        x, y = math.cos(a), math.sin(a)
        c.wax.append(S.tube('r', [(x * .66, y * .66, 1.19), (x * .755, y * .755, 1.262), (x * .795, y * .795, 1.20), (x * .735, y * .735, 1.262 - L * .6), (x * .730, y * .730, 1.262 - L)], [(.075, .016), (.065, .020), (.048, .020), (.034, .016), (.026, .018)], seg=10, sub=20, up=(-y, x, 0)))
    c.finish(tris=900, vx=.0095, mat=m.tallow)
    k.add('rod', beam((-.80, .07, 1.325), (.82, .02, 1.335), .060, 5), 90)
    dip = [S.tube('d', [(-.42 + i * .17, .055 - .008 * i, 1.30), (-.42 + i * .17, .055 - .008 * i, 1.12)], [.022, .034], seg=9, sub=6, mat=m.wax) for i in range(6)]
    k.add('dips', dip, 200, sharp=None)
    ld = [bar([(.30, -.22, 1.14), (.40, -.36, 1.34), (.52, -.55, 1.49)], .017, 2, mat=m.iron), S.ball('l', (.28, -.19, 1.165), (.085, .085, .045), seg=12, mat=m.iron)]
    k.add('ladle', ld, 110, sharp=None)
    k.flame((0, -.56, .13))


def taper_candle(h=.36, r=.024, seed=0, seg=10):
    """Hanging by its wick from the origin, drawn in many dips: thicker below."""
    q = S.rng(seed)
    b = q.normal(0, .006)
    return [S.tube('c', [(0, 0, -.055), (b, 0, -.08), (b, 0, -.055 - h * .5), (0, 0, -.05 - h), (0, 0, -.062 - h)], [.007, r * .62, r * .88, r, r * .5], seg=seg, sub=12)]


@piece('candle_rack', 'vault', 8, stretch=.2)
def candle_rack(k):
    """Three tiers of candles hung to harden. There will be an office tonight, then."""
    fr = []
    for s in (-1, 1):
        x = s * 1.0
        fr += [beam((x, -.36, 0), (x, -.20, 1.96), (.095, .085), 3 + s, dark=True), beam((x, .36, 0), (x, .20, 1.96), (.095, .085), 6 + s, dark=True)]
        fr += [beam((x, -.34, z), (x, .34, z), (.07, .06), 10 + s + i, dark=True, up=(0, 0, 1)) for i, z in enumerate((.20, .76, 1.34, 1.90))]
    fr += [beam((-1.06, 0, .20), (1.06, 0, .20), (.09, .06), 20, dark=True)]
    k.add('frame', fr, 900)
    q = S.rng(4)
    poses, rods = [], []
    for z in (.84, 1.42, 1.96):
        for y in (-.20, .0, .20):
            rods.append(S.tube('r', [(-1.05, y, z), (1.05, y + q.normal(0, .01), z + q.normal(0, .006))], .016, seg=7, sub=6, mat=m.woodx))
            for i in range(17):
                if q.random() < .10:
                    continue
                poses.append((int(q.integers(0, 4)), (-.88 + i * .110 + q.normal(0, .006), y, z), (q.normal(0, 2), q.normal(0, 2), q.uniform(0, 360)), q.uniform(.93, 1.05)))
    k.add('rods', rods, 300, sharp=None, texel=.5)
    hi = many([K.fuse(taper_candle(.36, .027, i), .0065, 'c', 1) for i in range(4)], poses, m.wax, 'candles')
    lo = many([S._fix(mg.util.new_obj('l', *S._skin([np.array([(math.cos(a) * r, math.sin(a) * r, z) for a in np.linspace(.4, .4 + 2 * math.pi, 4, endpoint=False)]) for r, z in ((.010, -.05), (.0235, -.20), (.030, -.425))], False, True))) for _ in range(4)], poses, None, 'low')
    k.add('candles', hi, 2400, low=lo, cage=.014, sharp=None, texel=.8)
    tray = [board((-.96, y, .255), (.96, y, .255), .20, .035, seed=30 + i, vx=.012) for i, y in enumerate((-.21, .0, .21))]
    k.add('tray', tray, 180)
    c = Candles(k)
    for i, (x, y, r) in enumerate(((-.55, -.10, .20), (.10, .08, .24), (.62, -.08, .17))):
        c.pool((x, y, .272), r, i + 2, (1.3, .8), h=.026)
    c.wax.append(S.wax_drips('run', [(-.50, -.318, .27), (-.42, -.318, .27), (.60, -.318, .27), (.16, -.318, .27)], (.08, .22), (.011, .016), 3))
    c.finish(tris=220, vx=.0085, mat=m.tallow)


@piece('candle_great', 'vault', 5, stretch=.25)
def candle_great(k):
    """One candle for every soul was too many. They poured one for all of them."""
    q = S.rng(14)
    c = Candles(k)
    c.wax.append(S.lathe('b', [(.02, .10), (.40, .10), (.36, .40), (.335, 1.0), (.325, 1.7), (.315, 2.20), (.33, 2.34), (.315, 2.42), (.25, 2.38), (.16, 2.22), (.02, 2.18)], 44, .012, 3))
    for i in range(30):                                                  # the years it has burned, one over the other
        a = i / 30 * 2 * math.pi + q.normal(0, .08)
        L, w = q.uniform(.5, 2.0), q.uniform(.026, .052)
        R = .335
        p = [(R * .90, 2.38), (R * 1.03, 2.37), (R * 1.07, 2.25), (R * 1.07 + .02 * L, 2.30 - L * .5), (R * 1.10 + .03 * L, 2.30 - L)]
        c.wax.append(S.tube('r', [(math.cos(a) * r, math.sin(a) * r, max(z, .10)) for r, z in p], [w * .8, w * 1.1, w, w * .8, w * 1.35], seg=9, sub=24))
    for z, r, h, s in ((.08, .60, .10, 2), (.16, .52, .09, 5), (.25, .45, .08, 7)):
        c.pool((0, 0, z), r, s, h=h)
    for i, (a, d, h) in enumerate(((-2.0, .47, .17), (-1.2, .50, .11), (-.3, .48, .20), (2.3, .48, .13))):
        c.add((math.cos(a) * d, math.sin(a) * d, .22), .034, h, 20 + i, drips=6)
    c.rim.append(S.lathe('rim', [(.27, 2.392), (.16, 2.25), (.001, 2.20)], 24, mat=m.glow_wax))
    c.wick.append(S.tube('wick', [(0, 0, 2.17), (.012, 0, 2.38), (.05, .01, 2.47)], [.020, .018, .010], seg=7, sub=8, mat=m.coal))
    c.finish(tris=2300, vx=.0115, mat=m.tallow)
    k.flame((.03, 0, 2.47))
    tr = [S.lathe('t', [(.02, .045), (.60, .050), (.635, .085), (.645, .080), (.61, .030), (.02, .025)], 40, .006, 4, smooth_profile=False, mat=m.iron_dk)]
    tr += [bar([(math.cos(a) * .50, math.sin(a) * .50, .05), (math.cos(a) * .62, math.sin(a) * .62, .01)], .035, i, square=True, mat=m.iron_dk) for i, a in enumerate((-1.57, .52, 2.62))]
    k.add('tray', tr, 420)
    nl = []
    for i in range(13):                                                  # a nail for every year
        a, z = i * 2.4 + .3, .75 + i * .105
        nl.append(S.nail('n', (math.cos(a) * .425, math.sin(a) * .425, z), (-math.cos(a), -math.sin(a), -.15), .16, .034, seed=i, mat=m.iron))
    k.add('nails', nl, 420, sharp=None)


@piece('mould_table', 'vault', 6, stretch=.25)
def mould_table(k):
    """The bench of the chandler: a frame of tin moulds, the last pour still in them."""
    tp = [board((-.99, -.345 + i * .23, .775), (.99, -.345 + i * .23, .775), .222, .060, seed=40 + i, vx=.0125, wear=2) for i in range(4)]
    k.add('top', tp, 480, texel=1.1)
    fr = [beam((x, y, 0), (x * .97, y * .95, .75), .115, 3 + i, dark=True) for i, (x, y) in enumerate(((-.86, -.36), (.86, -.36), (.86, .36), (-.86, .36)))]
    fr += [beam((-.84, 0, .22), (.84, 0, .22), (.10, .07), 9, dark=True)] + [beam((x, -.36, .22), (x, .36, .22), (.09, .07), 11 + i, dark=True, up=(0, 0, 1)) for i, x in enumerate((-.85, .85))]
    k.add('legs', fr, 380)
    z = .806
    ms = [board((-.76, y, zz), (.12, y, zz), .30, .030, seed=60 + i, vx=.010, mat=m.woodx) for i, (y, zz) in enumerate(((.13, z + .09), (.13, z + .31)))]
    ms += [beam((x, y, z), (x, y, z + .32), .045, 70 + i) for i, (x, y) in enumerate(((-.74, .01), (.10, .01), (-.74, .25), (.10, .25)))]
    k.add('frame', ms, 240)
    at = [(-.66 + i * .112, .05 + j * .16, z) for i in range(7) for j in range(2)]
    tb = [S.tube('m', [(x, y, zz + .035), (x, y, zz + .355)], [.026, .035], seg=10, sub=4, mat=m.tin) for x, y, zz in at]
    k.add('moulds', tb, 560, texel=.8)
    c = Candles(k)
    c.wax += [S.ball('f', (x, y, zz + .358), (.031, .031, .012), seg=10) for i, (x, y, zz) in enumerate(at) if i not in (4, 9)]
    c.add((.78, .20, z), .040, .15, 3, drips=8)
    c.add((.68, .27, z), .030, .07, 5, lit=False)
    c.pool((.74, .22, z), .13, 3, h=.018)
    c.pool((.30, -.20, z), .16, 6, (1.4, .8), h=.014)
    c.wax.append(S.wax_drips('w', [(.28, -.470, z), (.38, -.472, z), (.20, -.470, z)], (.10, .26), (.011, .016), 2))
    c.finish(tris=480, vx=.0068, mat=m.tallow)
    bn = [S.tube('b', [(-.80 + .014 * i, -.42 + .05 * i, z + .022 + .036 * (i % 2)), (-.38 + .010 * i, -.36 + .045 * i, z + .022 + .036 * (i % 2))], [.015, .023], seg=8, sub=5, mat=m.wax) for i in range(6)]
    bn.append(S.rope('r', [(-.62, -.44, z + .01), (-.60, -.40, z + .07), (-.57, -.22, z + .09), (-.55, -.12, z + .05), (-.55, -.10, z + .01)], .007, mat=m.thread))
    k.add('bundle', bn, 260, sharp=None)
    pn = [S.lathe('p', [(.02, .010), (.10, .012), (.135, .05), (.15, .10), (.158, .105)], 26, .003, 3, thick=.010, loc=(.62, -.16, z), mat=m.iron_dk), bar([(.74, -.21, z + .09), (.84, -.25, z + .12), (.95, -.30, z + .13)], .013, 3, mat=m.iron_dk), S.lathe('pw', [(.138, .070), (.07, .074), (.001, .074)], 20, loc=(.62, -.16, z), mat=m.tallow)]
    k.add('pan', pn, 240, sharp=None)


@piece('wax_spill', 'vault', 4, stretch=2, tall=.045)
def wax_spill(k):
    """A floor nobody scraped."""
    c = Candles(k)
    for x, y, r, s, q, h in ((0, 0, .72, 3, (1.25, .95), .028), (.52, .30, .42, 5, (1.1, .9), .034), (-.56, -.28, .46, 8, (1.15, .85), .031), (-.30, .46, .34, 11, (1.2, .9), .026), (.66, -.38, .30, 13, (1, .9), .024), (.06, -.10, .42, 17, (1.2, .8), .044)):
        c.pool((x, y, 0), r, s, q, h=h)
    c.finish(tris=2600, vx=.0105, mat=m.tallow)
