"""Props kit: wood, metal and cloth."""
from props_lib import *  # noqa: F401, F403


def plank_box(k, w, d, h, seed, z0=0.0, gap=.012):
    r = S.rng(seed)
    out = []
    n = 4
    for s in (-1, 1):
        for i in range(n):
            z = z0 + h * (i + .5) / n
            ww = h / n - gap * r.uniform(.4, 1.4)
            out.append(board((-w / 2 + .02, s * (d / 2 - .03) + r.normal(0, .002), z + r.normal(0, .004)), (w / 2 - .02, s * (d / 2 - .03) + r.normal(0, .003), z + r.normal(0, .004)), ww, .026, (0, s, 0), seed + i * 7 + s, vx=.008))
            out.append(board((s * (w / 2 - .03) + r.normal(0, .002), -d / 2 + .02, z), (s * (w / 2 - .03), d / 2 - .02, z + r.normal(0, .004)), ww, .026, (s, 0, 0), seed + i * 11 + s + 40, vx=.008))
    return out


@piece('crate', 'craft', 6)
def crate(k):
    r = S.rng(5)
    W = .7
    k.add('core', S.box('core', (0, 0, .28), (.6, .6, .50), mat=m.void), 12, texel=.3)
    k.add('planks', plank_box(k, W - .03, W - .03, .64, 3, .03), 900)
    top = []
    for i in range(5):
        x = -W / 2 + .075 + i * .1375
        if i == 3:
            top.append(board((x + .01, -.33, .672), (x - .02, .02, .668), .125, .026, seed=77, ends=(0, .16), vx=.008))
            continue
        top.append(board((x, -.335 + r.normal(0, .006), .672 + r.normal(0, .003)), (x + r.normal(0, .008), .335, .672), .128, .026, seed=60 + i, vx=.008))
    k.add('top', top, 420)
    fr = []
    e = W / 2 - .018
    for sx in (-1, 1):
        for sy in (-1, 1):
            fr.append(beam((sx * (e - .03), sy * e, 0), (sx * (e - .03), sy * e, .69), (.085, .036), 90 + sx + 3 * sy, dark=True, up=(0, sy, 0)))
    for s in (-1, 1):
        for z in (.05, .625):
            fr.append(beam((-e, s * e, z), (e, s * e, z + r.normal(0, .006)), (.085, .036), int(110 + z * 40 + s), dark=True, up=(0, s, 0)))
            fr.append(beam((s * e, -e, z), (s * e, e, z + r.normal(0, .006)), (.085, .036), int(140 + z * 40 + s), dark=True, up=(s, 0, 0)))
        fr.append(beam((-e + .05, s * (e + .001), .08), (e - .05, s * (e + .001), .6), (.075, .03), 170 + s, dark=True, up=(0, s, 0)))
    k.add('frame', fr, 760)
    ir = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            for z in (.055, .62):
                ir.append(S.nail('n', (sx * (e - .03), sy * (e + .022), z), (0, -sy, 0), .04, .014, seed=int(z * 100) + sx, mat=m.iron))
                ir.append(S.nail('n', (sx * (e + .022), sy * (e - .05), z), (-sx, 0, 0), .04, .014, seed=int(z * 100) + sy, mat=m.iron))
    k.add('nails', ir, 260, sharp=None)


@piece('barrel', 'craft', 5)
def barrel(k):
    r = S.rng(4)
    n = 15
    prof = lambda z: .232 + .062 * math.sin(math.pi * np.clip(z / .88, 0, 1)) ** .8
    st = []
    for i in range(n):
        a0 = i / n * 2 * math.pi
        da = 2 * math.pi / n
        zs = np.linspace(0, .885 + r.normal(0, .006) - (.10 if i == 4 else 0), 9)
        off = r.normal(0, .003)
        v, f = [], []
        for z in zs:
            R = prof(z) + off
            for rr, s in ((R, -1), (R + .002, 0), (R, 1), (R - .026, 1), (R - .026, -1)):
                a = a0 + s * (da / 2 - .012)
                v.append((math.cos(a) * rr, math.sin(a) * rr, z))
        m_ = 5
        for j in range(len(zs) - 1):
            for q in range(m_):
                f.append((j * m_ + q, j * m_ + (q + 1) % m_, (j + 1) * m_ + (q + 1) % m_, (j + 1) * m_ + q))
        f += [tuple(range(m_ - 1, -1, -1)), tuple((len(zs) - 1) * m_ + q for q in range(m_))]
        o = S._fix(mg.util.new_obj('stave', v, f, m.woodz if i % 4 else m.wooddz))
        K.remesh(o, .0085)
        K.smooth(o, 1)
        K.displace(o, .004, 30, 3, i, 'ridged', stretch=(1, 1, .06))
        K.chip(o, 6, (.012, .03), .4, i, mask=lambda p, n: (p[:, 2] > .8) + .1)
        st.append(o)
    k.add('staves', st, 820, voxel=.012)
    lid = [board((-.215 + .0 * i, -.17 + i * .085, .835 + r.normal(0, .002)), (.215, -.17 + i * .085 + r.normal(0, .002), .835), .08, .024, seed=20 + i, vx=.0085) for i in range(5)]
    for o in lid:
        p = co(o)
        d = np.linalg.norm(p[:, :2], axis=1)
        p[:, :2] *= np.minimum(1, .222 / np.maximum(d, 1e-6))[:, None]
        set_co(o, p)
    k.add('lid', lid, 260)
    hp = [hoop(prof(z) + .004, z, w, .009, seg=48, wob=.003, seed=i, mat=m.iron) for i, (z, w) in enumerate(((.10, .05), (.27, .038), (.62, .038), (.79, .05)))]
    k.add('hoops', hp, 640, sharp=40)
    nn = [S.nail('n', (math.cos(a) * (prof(z) + .016), math.sin(a) * (prof(z) + .016), z), (-math.cos(a), -math.sin(a), 0), .03, .013, seed=i, mat=m.iron) for i, (a, z) in enumerate(((-1.2, .10), (-1.9, .27), (-1.4, .62), (-1.7, .79), (.4, .79), (2.4, .10)))]
    nn.append(S.lathe('bung', [(.001, .02), (.026, .018), (.03, 0), (.022, -.02)], 16, loc=(.03, -.306, .45), rot=(90, 0, 0), mat=m.woody))
    k.add('nails', nn, 130, sharp=None)
    c = Candles(k)                                                       # sealed with wax
    c.pool((.05, .02, .845), .13, 6, h=.014)
    c.wax.append(S.wax_drips('w', [(math.cos(a) * .285, math.sin(a) * .285, .80) for a in (-1.55, -1.35, -1.8)], (.08, .2), (.010, .016), 2))
    c.finish(tris=170, vx=.0065, mat=m.wax_dk)


@piece('shard_wood_a', 'craft', 2, stretch=.6)
def shard_wood_a(k):
    k.add('w', board((-.29, .01, .022), (.29, -.01, .020), .105, .026, seed=5, ends=(.20, .13), vx=.006), 170)
    k.add('n', S.nail('n', (.19, .02, .052), (0, 0, -1), .035, .014, seed=2, mat=m.iron), 30, sharp=None)


@piece('shard_wood_b', 'craft', 2, stretch=.6)
def shard_wood_b(k):
    k.add('w', [board((-.17, .015, .02), (.17, -.01, .018), .062, .024, seed=15, ends=(.15, .02), vx=.0055), board((-.10, -.028, .012), (.13, -.034, .014), .028, .018, seed=17, ends=(.06, .12), vx=.005)], 170)


def pew_end(x, seed, h=.93, lean=0):
    o = [(-.28, 0), (.27, 0), (.27, .10), (.22, .16), (.22, .42), (.27, .50), (.25, .60), (.17, .66), (.13, .78), (.15, .86), (.09, h + .02), (0, h + .07), (-.08, h), (-.10, .88), (-.05, .80), (-.10, .72), (-.20, .62), (-.24, .5), (-.24, .14), (-.28, .10)]
    # outline in (y, z): the front (seat side) is -Y
    v = [(sx, -y, z) for sx in (-.038, .038) for y, z in o]
    n = len(o)
    f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)]
    b = S._fix(mg.util.new_obj('end', v, f, m.wooddz))
    cut = [S.box('c', (s * .045, -.02, .33), (.03, .30, .26)) for s in (-1, 1)]
    K.boolean(b, cut)
    K.remesh(b, .0095)
    K.smooth(b, 2)
    K.displace(b, .005, 26, 3, seed, 'ridged', stretch=(1, 1, .07))
    K.displace(b, .010, 2.5, 2, seed, vector=True)
    K.chip(b, 26, (.015, .045), .4, seed + 1)
    return S.place(b, (x, .05, 0), (0, lean, 0))


@piece('pew', 'craft', 6)
def pew(k):
    r = S.rng(1)
    k.add('ends', [pew_end(-1.055, 3), pew_end(1.055, 8)], 640)
    b = [board((-1.04, -.13 + i * .125, .435 + .004 * i), (1.04, -.13 + i * .125 + r.normal(0, .004), .435 + r.normal(0, .004)), .118, .038, seed=10 + i, vx=.011) for i in range(3)]
    b += [board((-1.04, .19 + .06 * i, .55 + .135 * i), (1.04, .19 + .06 * i, .55 + .135 * i + r.normal(0, .004)), .128, .028, (0, -1, .35), 20 + i, vx=.010) for i in range(3)]
    b.append(board((-1.04, .325, .945), (1.04, .325, .94), .07, .075, seed=31, dark=True, vx=.012))
    b.append(board((-1.04, -.06, .30), (1.04, -.06, .30), .11, .035, (0, -1, 0), 33, dark=True, vx=.011))
    k.add('boards', b, 760)
    k.add('nails', [S.nail('n', (s * 1.10, y, z), (-s, 0, 0), .05, .016, seed=i, mat=m.iron) for i, (s, y, z) in enumerate(((1, -.05, .44), (1, .1, .44), (-1, -.05, .44), (-1, .1, .44), (1, .27, .7), (-1, .27, .7)))], 130, sharp=None)
    # a hymn book and a burnt-down stub, left behind
    k.add('book', [S.place(S.box('bk', (0, 0, .02), (.17, .23, .045), mat=m.leather), (.42, -.03, .455), (0, 0, 22)), S.place(S.box('pg', (0, 0, .02), (.158, .215, .034), mat=m.paper), (.428, -.033, .456), (0, 0, 22))], 40)
    c = Candles(k)
    c.add((-.62, -.09, .455), .022, .045, 3, lit=False)
    c.pool((-.62, -.09, .455), .055, 2, h=.012)
    c.wax.append(S.wax_drips('w', [(-.60, -.20, .455), (-.66, -.198, .455)], (.05, .14), (.008, .012), 2))
    c.finish(tris=130, vx=.0055, mat=m.wax_dk)


@piece('pew_broken', 'craft', 5, stretch=.35)
def pew_broken(k):
    r = S.rng(2)
    e1 = S.place(pew_end(0, 3, .88), (0, 0, 0), (0, -9, 0))
    S.place(e1, (-.98, .12, -.01))
    e2 = S.place(pew_end(0, 8), (0, 0, 0), (84, 0, 0))                     # fallen on its back
    S.place(e2, (.72, -.32, .05), (0, 4, 68))
    k.add('ends', [e1, e2], 560)
    b = []
    for i in range(3):                                                   # the seat snapped and hangs to the ground
        b.append(board((-.95, -.02 + i * .125, .44), (.12 + r.uniform(-.1, .15), -.02 + i * .125, .10 + .04 * i), .118, .038, seed=10 + i, ends=(0, .28), vx=.011))
    b.append(board((-.96, .32, .60), (.05, .32, .24), .13, .03, (0, -1, .3), 20, ends=(0, .3), vx=.010))
    b.append(board((-.98, .37, .76), (-.12, .40, .50), .13, .03, (0, -1, .3), 21, ends=(0, .35), vx=.010))
    b.append(board((-.98, .40, .86), (.98, .30, .14), .06, .07, (0, -1, 0), 22, dark=True, ends=(0, .1), vx=.012))
    b.append(board((.10, .02, .03), (1.02, -.10, .10), .12, .035, seed=23, ends=(.3, 0), vx=.011))
    b.append(board((.22, .20, .03), (1.05, .32, .03), .12, .032, seed=24, ends=(.25, .05), vx=.011))
    b.append(board((-.30, -.42, .03), (.40, -.36, .16), .10, .03, seed=25, ends=(.2, .15), vx=.010))
    k.add('boards', b, 900)
    sp = [board(p, q, .035, .018, seed=40 + i, ends=(.10, .10), vx=.0065) for i, (p, q) in enumerate((((.0, -.2, .02), (.24, -.3, .02)), ((-.5, -.35, .015), (-.32, -.22, .015)), ((.55, .1, .1), (.7, .28, .05)), ((-.1, .45, .02), (.18, .42, .02))))]
    k.add('splinters', sp, 140)
    k.add('nails', [S.nail('n', p, d, .10, .018, bend=.7, seed=i, mat=m.iron) for i, (p, d) in enumerate((((.10, .06, .19), (.2, 0, -1)), ((-.05, .32, .32), (0, .6, -1)), ((.45, -.25, .02), (1, .3, 0)), ((.02, .2, .22), (.5, .2, 1))))], 100, sharp=None)


@piece('brazier', 'craft', 6)
def brazier(k):
    legs = []
    for i in range(3):                                                   # legs are three great nails, heads up
        a = i / 3 * 2 * math.pi + math.pi / 6
        d = np.array([math.cos(a), math.sin(a), 0])
        legs.append(bar([d * .335 + (0, 0, 0), d * .30 + (0, 0, .10), d * .20 + (0, 0, .45), d * .215 + (0, 0, .75), d * .29 + (0, 0, .98)], [.012, .021, .028, .030, .032], i, square=True, twist=25, sub=22, mat=m.iron_dk))
        legs.append(bar([d * .285 + (0, 0, .97), d * .30 + (0, 0, 1.01), d * .305 + (0, 0, 1.03)], [.048, .058, .04], i + 5, square=True, sub=5, mat=m.iron_dk))
        legs.append(S.ball('f', d * .325 + (0, 0, .012), (.045, .035, .018), (0, 0, math.degrees(a)), 12, m.iron_dk))
    k.add('legs', legs, 640)
    k.add('ring', [hoop(.205, .40, .034, .02, seg=36, wob=.006, seed=2, mat=m.iron_dk)] + [bar([(math.cos(a) * .2, math.sin(a) * .2, .40), (0, 0, .43)], .012, i, mat=m.iron_dk) for i, a in enumerate((.52, 2.62, 4.71))], 260, sharp=None)
    bowl = S.lathe('bowl', [(.05, .74), (.16, .765), (.255, .86), (.29, .98), (.315, 1.0)], 44, .010, 3, thick=.018, mat=m.iron)
    rough(bowl, .0095, .003, 9, 4, 14)
    k.add('bowl', bowl, 520)
    pet = []
    for i in range(12):                                                  # a crown of nail points around the rim
        a = i / 12 * 2 * math.pi + .1
        d = np.array([math.cos(a), math.sin(a), 0])
        h = 1.25 - .035 * (i % 3) - (.09 if i == 7 else 0)
        pet.append(bar([d * .285 + (0, 0, .90), d * .325 + (0, 0, 1.03), d * (.335 if i != 4 else .39) + (0, 0, h)], [.019, .017, .003], i, square=True, sub=9, mat=m.iron_dk))
    pet.append(hoop(.322, 1.005, .03, .022, seg=44, wob=.006, seed=4, mat=m.iron_dk))
    k.add('crown', pet, 760, sharp=40)
    r = S.rng(6)

    def coal(i, a, d, s, mat):
        o = S.ball('c', (0, 0, 0), (.050 * s, .040 * s, .034 * s), seg=12, mat=mat)
        K.displace(o, .02 * s, 16, 2, i, vector=True)
        return S.place(o, (math.cos(a) * d, math.sin(a) * d, .985 + (1 - (d / .26) ** 2) * .05), (r.uniform(-25, 25), r.uniform(-25, 25), r.uniform(0, 360)))
    # the bed: packed coals with the fire only in the gaps, baked onto one low dome
    bed = [S.lathe('bed', [(.268, .958), (.18, 1.0), (.09, 1.018), (.001, 1.024)], 24, mat=m.ember)]
    bed += [coal(i, i * 2.39996, .252 * math.sqrt((i + .5) / 62), r.uniform(.72, 1.05), m.coal if i % 9 else m.ember) for i in range(62)]
    low = S.lathe('coals_low', [(.272, .962), (.19, 1.022), (.10, 1.044), (.001, 1.050)], 18)
    k.add('coals', bed, 100, sharp=None, cage=.055, low=low, texel=1.5)
    k.add('lumps', [coal(80 + i, a, d, 1.35, m.coal) for i, (a, d) in enumerate(((.4, .20), (1.5, .13), (2.4, .21), (3.5, .17), (4.4, .08), (5.3, .20)))], 170, sharp=None)
    k.flame((0, 0, 1.02))


@piece('lantern_floor', 'craft', 4)
def lantern_floor(k):
    fr = [S.lathe('base', [(.215, .035), (.215, .06), (.19, .075), (.17, .10), (.001, .10)], 6, smooth_profile=False, mat=m.iron)]
    fr[0] = rough(fr[0], .0075, .002, 14, 2, 5)
    for i in range(3):
        a = i / 3 * 2 * math.pi + .5
        fr.append(S.ball('ft', (math.cos(a) * .185, math.sin(a) * .185, .022), (.032, .032, .024), seg=12, mat=m.iron))
    k.add('base', fr, 240)
    b = []
    for i in range(6):
        a = i / 6 * 2 * math.pi + math.pi / 6
        d = np.array([math.cos(a), math.sin(a), 0])
        bend = .03 if i == 2 else 0
        b.append(bar([d * .165 + (0, 0, .09), d * (.195 - bend) + (0, 0, .30), d * (.195 - bend) + (0, 0, .52), d * .15 + (0, 0, .72)], .0125, i, square=True, sub=14))
    b += [hoop(.193, z, .022, .012, seg=30, wob=.004, seed=int(z * 10)) for z in (.30, .53)]
    k.add('cage', b, 620, sharp=40)
    roof = S.lathe('roof', [(.20, .70), (.205, .725), (.165, .76), (.10, .84), (.075, .93), (.05, .955), (.001, .96)], 36, .006, 5, mat=m.bronze)
    k.add('roof', rough(roof, .008, .002, 12, 3, 9), 380, texel=1.15)
    top = [S.tube('ring', [(math.cos(a) * .058, 0, 1.03 + math.sin(a) * .062) for a in np.linspace(0, 2 * math.pi, 14, endpoint=False)], .011, seg=6, sub=20, closed=True, mat=m.iron)]
    for i in range(6):
        a = i / 6 * 2 * math.pi + math.pi / 6
        d = np.array([math.cos(a), math.sin(a), 0])
        top.append(bar([d * .175 + (0, 0, .735), d * .215 + (0, 0, .765), d * .225 + (0, 0, .80)], [.014, .011, .003], i + 9, square=True, sub=6))
    k.add('top', top, 230, sharp=None)
    c = Candles(k)
    c.add((.01, 0, .10), .062, .27, 3, drips=9)
    c.pool((.01, 0, .10), .125, 3, h=.02)
    c.wax.append(S.wax_drips('w', [(math.cos(a) * .185, math.sin(a) * .185, .098) for a in (-1.2, -1.9, -.4, 1.2)], (.03, .08), (.012, .018), 3))
    c.finish(tris=320, vx=.007)


@piece('torch_wall', 'craft', 3, stretch=.3)
def torch_wall(k):
    pl = S.plate('pl', [(-.055, -.06), (.055, -.06), (.06, .12), (.035, .20), (0, .27), (-.035, .20), (-.06, .12)], .02, .006, wobble=.003, seed=3, loc=(0, .16, .10), mat=m.iron)
    k.add('plate', pl, 150)
    arm = [bar([(0, .155, .16), (0, .05, .10), (0, -.07, .15), (0, -.09, .26)], [.016, .016, .014, .012], 2, square=True, sub=18)]
    arm += [hoop(rr, z, .018, .010, loc=(0, -.085, 0), seg=20, wob=.002, seed=i) for i, (z, rr) in enumerate(((.28, .036), (.46, .066)))]
    for i in range(4):
        a = i * math.pi / 2 + .6
        d = np.array([math.cos(a), math.sin(a), 0])
        arm.append(bar([np.array([0, -.085, .24]) + d * .015, np.array([0, -.085, .36]) + d * .05, np.array([0, -.085, .47]) + d * .068, np.array([0, -.085, .565]) + d * .075], [.009, .010, .009, .003], i, square=True, sub=9))
    k.add('iron', arm, 460, sharp=40)
    sh = beam((0, -.06, .03), (0, -.088, .48), .040, 5, dark=True)
    k.add('shaft', sh, 60)
    hd = S.tube('hd', [(0, -.086, .44), (0, -.087, .52), (0, -.088, .60), (0, -.088, .66)], [.040, .054, .050, .022], seg=20, mat=m.linen_dk)
    K.remesh(hd, .006)
    K.displace(hd, .012, 20, 3, 4, 'ridged', stretch=(.5, .5, 1.6))
    k.add('rag', hd, 180, sharp=None)
    k.add('coal', [S.ball('e', (0, -.088, .655), (.032, .032, .03), seg=12, mat=m.ember), S.ball('e2', (.01, -.10, .68), (.018, .018, .02), seg=10, mat=m.coal)], 60, sharp=None)
    k.add('nails', [S.nail('n', (x, .145, z), (0, 1, 0), .04, .014, seed=i, mat=m.iron_dk) for i, (x, z) in enumerate(((-.03, .07), (.03, .075), (0, .31)))], 60, sharp=None)
    k.flame((0, -.088, .62))


@piece('chandelier_fallen', 'craft', 7)
def chandelier_fallen(k):
    R = .82
    tilt = (13, -9, 0)
    place = lambda o: S.place(o, (0, 0, .165), tilt)
    ir = [hoop(R, 0, .075, .032, seg=64, wob=.018, seed=3, mat=m.iron), hoop(.20, 0, .06, .03, seg=30, wob=.006, seed=4, mat=m.iron)]
    for i in range(6):
        a = i / 6 * 2 * math.pi
        d = np.array([math.cos(a), math.sin(a), 0])
        ir.append(bar([d * .19, d * .5 + (0, 0, -.02), d * R], .021, i, square=True, sub=10))
        if i != 4:
            ir.append(bar([d * R + (0, 0, .03), d * .5 + (0, 0, .24), d * .12 + (0, 0, .52), (0, 0, .60)], .012, i + 9, sub=14))
    ir += [S.tube('rg', [(math.cos(a) * .055, 0, .645 + math.sin(a) * .055) for a in np.linspace(0, 6.283, 12, endpoint=False)], .012, seg=6, sub=18, closed=True, mat=m.iron)]
    k.add('wheel', [place(o) for o in ir], 1250, sharp=42)
    cups, c = [], Candles(k)
    r = S.rng(3)
    from mathutils import Euler, Vector
    e = Euler([math.radians(v) for v in tilt])
    for i in range(12):
        a = i / 12 * 2 * math.pi + .13
        d = np.array([math.cos(a), math.sin(a), 0]) * R
        cup = S.lathe('cup', [(.012, .035), (.03, .045), (.052, .075), (.056, .082)], 14, thick=.008, loc=d, mat=m.iron)
        pin = S.nail('pin', d + (0, 0, -.005), (0, 0, -1), .11, .02, seed=i, mat=m.iron)
        cups += [place(cup), place(pin)]
        q = np.array(e.to_matrix() @ Vector(d + (0, 0, .075))) + (0, 0, .165)
        if i in (0, 1, 3, 6, 7, 10):
            c.add(q, .030, r.uniform(.05, .13), i + 2, lit=i in (0, 6, 10), drips=5, long=(.05, .14) if i % 2 else None)
    k.add('cups', cups, 900, texel=.8, sharp=None)
    c.pool((-.25, -.78, .0), .15, 3, h=.018)
    c.pool((.70, .42, .0), .12, 5, h=.016)
    for i, (x, y, rz) in enumerate(((-.42, -.55, 40), (.30, -.66, 100), (.10, .50, -30))):
        c.wax.append(S.tube('stub', [(x, y, .028), (x + .13 * math.cos(math.radians(rz)), y + .13 * math.sin(math.radians(rz)), .028)], [.028, .026], seg=12))
    c.finish(tris=700, vx=.0075)
    top = np.array(e.to_matrix() @ Vector((0, 0, .70))) + (0, 0, .165)
    ch = [top, top + (-.05, -.09, -.06), (.05, -.30, .42), (.12, -.52, .22), (.05, -.72, .10), (-.18, -.84, .03), (-.42, -.78, .03), (-.55, -.88, .03)]
    k.add('chain', S.chain('ch', ch, .075, .013, ring=10, mat=m.iron_dk), 700, texel=.7, sharp=None)


@piece('banner_wall', 'craft', 6, stretch=.4)
def banner_wall(k):
    xs = np.linspace(-.40, .40, 9)
    row = lambda z, w=1.0, y=0: [(x * w + .012 * math.sin(z * 3), y - .012 * math.cos(x * 9 + z), z) for x in xs]
    cl = S.cloth('cloth', [row(3.10), row(2.5, .985), row(1.8, .96), row(1.0, .95), row(.02, .92)], res=(130, 230), folds=4, fold_amp=.016, fold_top=.35, torn=.24, rips=9, holes=7, thick=.012, seed=17, mat=m.ox)
    k.add('cloth', cl, 1100, sharp=None, cage=.02)
    # pale device: a bell struck through by a nail, ringed by drops
    def dev(o, y, seed, mat=m.thread):
        q = S.plate('d', [(x * 1.38, z * 1.2) for x, z in o], .008, .009, wobble=.002, seed=seed, mat=mat)
        K.displace(q, .005, 9, 2, seed, vector=True)
        return S.place(q, (.0, y, 1.92))
    bell = [(-.055, .30), (.055, .30), (.085, .22), (.10, .02), (.125, -.10), (.205, -.22), (.205, -.255), (-.205, -.255), (-.205, -.22), (-.125, -.10), (-.10, .02), (-.085, .22)]
    ds = [dev(bell, -.028, 1), dev([(-.055, .55), (.055, .55), (.055, .50), (.024, .49), (.020, .0), (.004, -.52), (-.004, -.52), (-.020, .0), (-.024, .49), (-.055, .50)], -.036, 2, m.linen)]
    ds += [dev([(x - .02, z), (x, z + .06), (x + .02, z), (x, z - .025)], -.028, 5 + i) for i, (x, z) in enumerate(((-.28, .10), (.28, .10), (-.28, -.12), (.28, -.12), (-.13, -.42), (.13, -.42)))]
    for s in (-1, 1):                                                    # woven border
        q = S.plate('bd', [(-.013, -1.0), (.013, -1.0), (.013, 1.05), (-.013, 1.05)], .007, .011, wobble=.003, seed=30 + s, mat=m.thread)
        ds.append(S.place(q, (s * .355, -.022, 1.98)))
    ds.append(S.place(S.plate('bt', [(-.38, -.014), (.38, -.014), (.38, .014), (-.38, .014)], .007, .011, wobble=.003, seed=40, mat=m.thread), (0, -.026, 2.88)))
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    cl.data.calc_loop_triangles()
    bvh = BVHTree.FromPolygons([v.co for v in cl.data.vertices], [t.vertices for t in cl.data.loop_triangles])

    def front(x, z):                                                     # the cloth pulled a little smooth under the stitching
        h = [bvh.ray_cast(Vector((x + d, -3, z)), Vector((0, 1, 0)))[0] for d in (-.03, 0, .03)]
        h = [q[1] for q in h if q is not None]
        return min(h) * .5 + sum(h) / len(h) * .5 if h else -.01
    for o in ds:
        p = co(o)
        p[:, 1] += [front(x, z) + .020 for x, z in p[:, [0, 2]]]
        set_co(o, p)
    k.add('device', ds, 420, sharp=None, cage=.012)
    k.add('rod', [bar([(-.45, 0, 3.135), (0, .003, 3.145), (.45, 0, 3.13)], .022, 4, mat=m.woodx, sub=16)] + [bar([(s * .43, 0, 3.135), (s * .475, 0, 3.135)], [.034, .012], 6, square=True, sub=4) for s in (-1, 1)], 120, sharp=None)
    k.add('ties', [hoop(.032, 0, .05, .008, loc=(x, 0, 3.13), rot=(0, 90, 0), seg=14, seed=i, mat=m.linen_dk) for i, x in enumerate((-.34, -.17, 0, .17, .34))], 200, sharp=None)


@piece('banner_field', 'craft', 7, keep=(True, True), stretch=.3)
def banner_field(k):
    base, top = np.array([0, 0, -.15]), np.array([.17, .22, 5.42])
    ax = lambda f: base + (top - base) * f
    k.add('pole', [bar([ax(0), ax(.3), ax(.62), ax(1)], [.055, .047, .042, .034], 3, mat=m.woodz, sub=30)], 200, sharp=None)
    cz = ax(.925)
    k.add('cross', [bar([cz + (-.42, .0, .015), cz + (0, -.03, 0), cz + (.42, .02, -.03)], .026, 5, mat=m.woodx, sub=12), S.nail('tip', ax(.985) + (0, 0, .11), (0, 0, -1), .2, .05, seed=2, mat=m.iron)], 150, sharp=None)
    k.add('lash', [S.rope('l', [cz + (math.cos(a) * .055, math.sin(a) * .055, -.03 + .012 * a / 2) for a in np.linspace(0, 18, 40)], .010, mat=m.rope)], 180, texel=.8, sharp=None)
    xs = np.linspace(-.40, .40, 9)

    def row(f, w=1.0, blow=0.0):
        c = cz + (0, -.05, -.02 - 3.5 * f)
        c[:2] -= (top - base)[:2] * 3.5 * f / 5.5 * .8
        return [(c[0] + x * w + blow * .25, c[1] - blow * (.6 + .5 * math.sin(x * 4 + f * 5)), c[2] + .03 * math.sin(x * 5)) for x in xs]
    cl = S.cloth('cloth', [row(0), row(.22, .98, .04), row(.5, .95, .10), row(.78, .93, .12), row(1.0, .90, .20)], res=(130, 230), folds=4, fold_amp=.030, fold_top=.12, torn=.34, rips=10, holes=9, thick=.014, seed=27, mat=m.ox)
    k.add('cloth', cl, 1300, sharp=None, cage=.03)
    ref = cl
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    ref.data.calc_loop_triangles()
    bvh = BVHTree.FromPolygons([v.co for v in ref.data.vertices], [t.vertices for t in ref.data.loop_triangles])

    def sew(o, z):                                                       # lay a cut-out onto the front of the blown cloth
        p = co(o)
        cx = float(ax((z + .15) / 5.57)[0]) + .03
        q = np.empty_like(p)
        for i, (x, y, zz) in enumerate(p):
            h = bvh.ray_cast(Vector((cx + x, -3, z + zz)), Vector((0, 1, 0)))
            yy = h[0].y if h[0] is not None else np.nan
            q[i] = (cx + x, yy, z + zz)
        bad = np.isnan(q[:, 1])
        q[bad, 1] = np.nanmedian(q[:, 1])
        q[:, 1] += -.004 + p[:, 1]
        set_co(o, K.co(o) * 0 + q)
        return o
    bell = [(-.06, .30), (.06, .30), (.09, .20), (.105, .02), (.13, -.10), (.21, -.22), (.21, -.255), (-.21, -.255), (-.21, -.22), (-.13, -.10), (-.105, .02), (-.09, .20)]
    bell = [(x * 1.35, z * 1.2) for x, z in bell]
    ds = [sew(S.plate('b', bell, .008, .010, wobble=.002, seed=1, mat=m.thread), 3.75), sew(S.plate('n', [(-.055, .55), (.055, .55), (.055, .50), (.024, .49), (.020, 0), (.004, -.50), (-.004, -.50), (-.020, 0), (-.024, .49), (-.055, .50)], .016, .010, wobble=.002, seed=2, mat=m.linen), 3.75)]
    k.add('device', ds, 260, sharp=None, cage=.012)
    from props_stone import block as _b
    st = [_b((math.cos(a) * d, math.sin(a) * d * .7, -.08), (s, s * .8, s * .75), (8 * math.cos(a * 3), 9 * math.sin(a * 2), math.degrees(a)), 500 + i, vx=.011, chips=12, mat=(m.slate, m.stone_dk)[i % 2]) for i, (a, d, s) in enumerate(((.3, .20, .24), (1.5, .19, .22), (2.7, .21, .25), (3.9, .20, .22), (5.1, .21, .26), (4.5, .10, .20)))]
    k.add('cairn', st, 420)


def pattern_sheet(name, w, d, step, fn, mats, bump, seed, thick=.012):
    """Woven rug: a fine grid whose faces take their substance from fn(x, y); bump(x, y) is the height."""
    nx, ny = int(round(w / step)), int(round(d / step))
    x, y = np.meshgrid(np.linspace(-w / 2, w / 2, nx + 1), np.linspace(-d / 2, d / 2, ny + 1))
    z = bump(x, y)
    v = np.stack([x.ravel(), y.ravel(), z.ravel()], 1)
    i = np.arange((nx + 1) * ny).reshape(ny, nx + 1)[:, :-1].ravel()
    f = np.stack([i, i + 1, i + nx + 2, i + nx + 1], 1)
    c = v[f].mean(1)
    idx = fn(c[:, 0], c[:, 1])
    keep = idx >= 0
    f, idx = f[keep], idx[keep]
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], f.tolist())
    for q in mats:
        me.materials.append(q)
    me.polygons.foreach_set('material_index', idx.astype(np.int32))
    me.polygons.foreach_set('use_smooth', [True] * len(f))
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.delete(bm, geom=[q for q in bm.verts if not q.link_faces], context='VERTS')
    bm.to_mesh(me)
    bm.free()
    return o


def sheet_low(name, outline, z, inner=6):
    """Flat low mesh with a skirt: outline = closed list of (x, y); z(x, y) = height."""
    bm = bmesh.new()
    top = [bm.verts.new((x, y, float(z(np.array(x), np.array(y))))) for x, y in outline]
    f = bm.faces.new(top)
    if f.normal.z < 0:
        f.normal_flip()
    bmesh.ops.triangulate(bm, faces=[f])
    e = [x for x in bm.edges if x.is_boundary]
    r = bmesh.ops.extrude_edge_only(bm, edges=e)
    for q in r['geom']:
        if isinstance(q, bmesh.types.BMVert):
            q.co.z = -.004
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    if sum(q.normal.z for q in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    for q in bm.edges:
        q.smooth = False if len(q.link_faces) == 2 and q.calc_face_angle(0) > .7 else True
    for q in bm.faces:
        q.smooth = True
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def _poly(x, y, pts):
    """Point in polygon for arrays."""
    ins = np.zeros(np.shape(x), bool)
    n = len(pts)
    for i in range(n):
        (x0, y0), (x1, y1) = pts[i], pts[(i + 1) % n]
        c = ((y0 > y) != (y1 > y)) & (x < (x1 - x0) * (y - y0) / ((y1 - y0) or 1e-9) + x0)
        ins ^= c
    return ins


BELL = [(-.05, .30), (.05, .30), (.085, .22), (.10, .02), (.125, -.10), (.205, -.22), (.205, -.27), (.035, -.27), (.05, -.33), (0, -.37), (-.05, -.33), (-.035, -.27), (-.205, -.27), (-.205, -.22), (-.125, -.10), (-.10, .02), (-.085, .22)]
NAIL = [(-.055, .30), (.055, .30), (.055, .24), (.022, .22), (.018, -.05), (0, -.34), (-.018, -.05), (-.022, .22), (-.055, .24)]


def runner_pattern(x, y):
    """0 field, 1 dark, 2 thread, 3 pale. Period 2 m along y, so that sections join."""
    n = noise.fbm(np.stack([x * 1, np.sin(y * math.pi), np.cos(y * math.pi)], 1), 14, 2, 3) * .006
    ax = np.abs(x + n)
    idx = np.zeros(len(x), int)
    idx[ax > .90] = 1
    idx[(ax > .855) & (ax < .90)] = 2
    idx[(ax > .70) & (ax <= .855)] = 1
    idx[(ax > .665) & (ax <= .70)] = 2
    t = np.mod(y + 1, .25) - .125                                          # border: small lozenges
    idx[(ax > .70) & (ax < .855) & (np.abs(ax - .778) + np.abs(t) * .8 < .062)] = 2
    idx[(ax > .70) & (ax < .855) & (np.abs(ax - .778) + np.abs(t) * .8 < .028)] = 0
    for cy, sh, s in ((-.5, BELL, 1.05), (.5, NAIL, 1.15)):
        u, v = x / s + n * 2, (y - cy) / s
        idx[_poly(u, v, sh)] = 3 if sh is NAIL else 2
        r = np.hypot(x * 1.0, (y - cy) * 1.0)
        idx[(np.abs(r - .44) < .013)] = 2
        a = np.arctan2(y - cy, x)
        idx[(np.abs(r - .50) < .022) & (np.abs(np.mod(a, math.pi / 8) - math.pi / 16) < .05)] = 2
    idx[(np.abs(np.abs(y)) < .012) & (ax < .60)] = 1
    return idx


def wear(idx, x, y, seed, amount, to=1):
    """Threadbare spots down to the backing."""
    w = noise.fbm(np.stack([x, y, x * 0], 1), 2.2, 5, seed, .62)
    idx = idx.copy()
    idx[w > amount] = to
    return idx


def _rug_mats():
    return [m.ox, m.ox_dk, m.thread, m.linen_dk]


def _rug_bump(x, y):
    f = np.sin(math.pi * np.clip((y + 1) / 2, 0, 1)) ** .7                 # flat at the joints
    n = noise.fbm(np.stack([np.ravel(x), np.ravel(y), np.ravel(x) * 0], 1), 1.6, 3, 4).reshape(np.shape(x))
    e = np.clip((.95 - np.abs(x)) / .05, 0, 1)
    return .0135 + n * .010 * f - .004 * (1 - e)


@piece('rug_runner', 'craft', 4, stretch=2)
def rug_runner(k):
    hi = pattern_sheet('rug', 1.9, 2.0, .0068, lambda x, y: wear(runner_pattern(x, y), x, y, 8, .34 + .5 * np.abs(y) ** 6), _rug_mats(), _rug_bump, 3)
    ys = np.linspace(-1, 1, 9)
    o = [(.95, y) for y in ys] + [(-.95, y) for y in ys[::-1]]
    lo = sheet_low('rl', o, lambda x, y: _rug_bump(x, y))
    k.add('rug', hi, 0, low=_grid_low(1.9, 2.0, 10, 10, _rug_bump), cage=.012, sharp=None)
    remove(lo)


def _grid_low(w, d, nx, ny, bump, cut=None):
    x, y = np.meshgrid(np.linspace(-w / 2, w / 2, nx + 1), np.linspace(-d / 2, d / 2, ny + 1))
    if cut is not None:
        y = cut(x, y)
    z = bump(x, y)
    v = np.stack([x.ravel(), y.ravel(), z.ravel()], 1).tolist()
    f = []
    for j in range(ny):
        for i in range(nx):
            a = j * (nx + 1) + i
            q = (a, a + 1, a + nx + 2, a + nx + 1)
            f += [(q[0], q[1], q[2]), (q[0], q[2], q[3])] if (i + j) % 2 else [(q[0], q[1], q[3]), (q[1], q[2], q[3])]
    rim = [i for i in range(nx + 1)] + [j * (nx + 1) + nx for j in range(1, ny + 1)] + [ny * (nx + 1) + i for i in range(nx - 1, -1, -1)] + [j * (nx + 1) for j in range(ny - 1, 0, -1)]
    n = len(v)
    for r in rim:
        v.append([v[r][0] * 1.002, v[r][1] * (1.0 if cut is None else 1.001), -.004])
    m_ = len(rim)
    for i in range(m_):
        a, b = rim[i], rim[(i + 1) % m_]
        f += [(b, a, n + i), (b, n + i, n + (i + 1) % m_)]
    o = mg.util.new_obj('low', v, f)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > .7:
            e.smooth = False
    bm.to_mesh(o.data)
    bm.free()
    return o


@piece('rug_end', 'craft', 4, stretch=2)
def rug_end(k):
    """Same runner, its front end (-Y) torn off; the back edge joins the runner."""
    def hem(x):
        return -.90 + .16 * noise.fbm(np.stack([x, x * 0, x * 0], 1), 2.6, 3, 7) + .10 * np.abs(noise.fbm(np.stack([x, x * 0 + 3, x * 0], 1), 9, 2, 9)) - .10 * np.clip(np.abs(x) - .75, 0, 1)

    def pat(x, y):
        idx = wear(runner_pattern(x, y), x, y, 21, .30 + .5 * np.clip(y, 0, 1) ** 6)
        h = hem(x)
        idx[y < h + .14] = np.where(noise.fbm(np.stack([x, y * .2, x * 0], 1), 40, 2, 5)[y < h + .14] > 0, 1, idx[y < h + .14])
        fr = np.mod(x + .01 * np.sin(y * 40), .021) < .0095                 # loose warp threads
        idx[(y < h) & (y > h - .10 - .05 * np.sin(x * 37)) & fr] = 3
        idx[(y < h) & ~((y > h - .10 - .05 * np.sin(x * 37)) & fr)] = -1
        return idx
    bump = lambda x, y: _rug_bump(x, y) + .006 * np.clip(-y - .4, 0, 1) * np.sin(np.asarray(x) * 7)
    hi = pattern_sheet('rug', 1.9, 2.0, .0068, pat, _rug_mats(), bump, 3)
    cut = lambda x, y: np.where(y < 0, y / 1.0 * -(hem(np.ravel(x)).reshape(np.shape(x)) - .02), y)
    k.add('rug', hi, 0, low=_grid_low(1.9, 2.0, 16, 10, bump, cut), cage=.012, sharp=None)
    r = S.rng(3)
    th = [S.tube('t', [(x, float(hem(np.array([x]))[0]) + .02, .010), (x + r.normal(0, .02), float(hem(np.array([x]))[0]) - .06, .006), (x + r.normal(0, .05), max(-1.0, float(hem(np.array([x]))[0]) - r.uniform(.08, .16)), .005)], [.006, .005, .004], seg=4, sub=6, mat=m.linen_dk) for x in np.linspace(-.9, .9, 26)]
    k.add('fringe', th, 420, texel=.5, sharp=None)


@piece('rug_round', 'craft', 8, stretch=2)
def rug_round(k):
    R = 2.1

    def pat(x, y):
        n = noise.fbm(np.stack([x, y, x * 0], 1), 7, 2, 3) * .010
        r, a = np.hypot(x, y) + n, np.arctan2(y, x)
        idx = np.zeros(len(x), int)
        idx[r > 1.62] = 1
        idx[(r > .92) & (r < 1.0)] = 1
        for rr, w in ((1.98, .022), (1.60, .022), (1.02, .016), (.90, .016), (.40, .016)):
            idx[np.abs(r - rr) < w] = 2
        s = np.mod(a, math.pi / 8) - math.pi / 16                         # sixteen bells in the outer band, mouths out
        u, v = s * r, 1.79 - r
        idx[_poly(u / .62, -v / .62 * -1, BELL)] = 2
        s = np.mod(a + math.pi / 16, math.pi / 8) - math.pi / 16
        idx[(np.abs(s * r) + np.abs(r - 1.79) < .035)] = 0
        s = np.mod(a, math.pi / 4) - math.pi / 8                          # eight nails point to the middle
        idx[_poly(s * r / .95, (r - 1.29) / .95, NAIL)] = 3
        s = np.mod(a + math.pi / 8, math.pi / 4) - math.pi / 8
        idx[(np.abs(s * r) * 1.6 + np.abs(r - 1.31) < .10) & ~(np.abs(s * r) * 1.6 + np.abs(r - 1.31) < .06)] = 2
        s = np.mod(a, math.pi / 6) - math.pi / 12                         # wheel in the centre
        idx[(r < .88) & (r > .44) & (np.abs(s * r) < .10 * (r - .40)) ] = 2
        idx[r < .36] = 1
        idx[_poly(x / .85, y / .85, BELL)] = 2
        w = noise.fbm(np.stack([x, y, x * 0], 1), 1.5, 5, 11, .62)
        idx[w > .36] = 1
        edge = R - .035 - .06 * np.abs(noise.fbm(np.stack([np.cos(a), np.sin(a), a * 0], 1), 4, 3, 5)) * 1.5
        fr = np.mod(a * R, .03) < .014
        rr = np.hypot(x, y)
        idx[(rr > edge) & fr] = 3
        idx[((rr > edge) & ~fr) | (rr > R)] = -1
        burn = (np.hypot(x - 1.25, y + 1.15) + n * 3) < .16
        idx[burn] = -1
        idx[(np.hypot(x - 1.25, y + 1.15) + n * 3 < .22) & ~burn] = 1
        return idx

    def bump(x, y):
        n = noise.fbm(np.stack([np.ravel(x), np.ravel(y), np.ravel(x) * 0], 1), 1.1, 3, 4).reshape(np.shape(x))
        return .0125 + n * .011
    hi = pattern_sheet('rug', 4.2, 4.2, .0125, pat, _rug_mats(), bump, 3)
    # low: polar grid with a skirt
    v, f = [(0, 0, float(bump(np.array([0.]), np.array([0.]))[0]))], []
    rs, n = [.55, 1.1, 1.6, 2.075], 36
    for rr in rs:
        a = np.linspace(0, 2 * math.pi, n, endpoint=False)
        x, y = np.cos(a) * rr, np.sin(a) * rr
        v += np.stack([x, y, bump(x, y)], 1).tolist()
    a = np.linspace(0, 2 * math.pi, n, endpoint=False)
    v += np.stack([np.cos(a) * 2.1, np.sin(a) * 2.1, a * 0 - .004], 1).tolist()
    f += [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)]
    for j in range(len(rs)):
        p, q = 1 + j * n, 1 + (j + 1) * n
        for i in range(n):
            f += [(p + i, q + i, q + (i + 1) % n), (p + i, q + (i + 1) % n, p + (i + 1) % n)]
    k.add('rug', hi, 0, low=mg.util.new_obj('low', v, f), cage=.012, sharp=None)


@piece('fence_iron', 'craft', 5, stretch=.4)
def fence_iron(k):
    _fence(k, False)


@piece('fence_bent', 'craft', 5, stretch=.35)
def fence_bent(k):
    _fence(k, True)


def _fence(k, bent):
    r = S.rng(4 + bent)
    ir = []
    top = 1.18
    zs = lambda x: .012 * math.sin(x * 2.3)
    sag = (lambda x: -.16 * math.exp(-((x - .25) / .42) ** 2)) if bent else (lambda x: 0)
    lean = (lambda x: -.17 * math.exp(-((x - .25) / .5) ** 2)) if bent else (lambda x: 0)
    # the rails reach exactly from end to end
    for z, w in ((.17, .018), (top - .06, .020)):
        pts = [(x, lean(x) * (z / 1.2) ** 1.3, z + zs(x) * .5 + sag(x) * (z / 1.2)) for x in np.linspace(-1, 1, 9)]
        ir.append(bar(pts, [(w * .55)] * 9, 3, square=True, sub=26))
    n = 9
    for i in range(n):
        x = -1 + (i + .5) * 2 / n
        if bent and i == 6:
            continue
        L = 1.45 - .05 * (i % 2) - (.22 if (not bent and i == 2) else 0)
        b = r.normal(0, .012, 3)
        if bent:
            y1, dz = lean(x), sag(x)
            pts = [(x, 0, .0), (x + b[0], y1 * .3, .45), (x + b[1] + .03 * (i - 5) * abs(y1) * 6, y1, 1.0 + dz), (x + b[1] + .05 * (i - 5) * abs(y1) * 6, y1 * 1.25, L + dz - (.05 if i % 2 else 0))]
        else:
            pts = [(x, 0, .0), (x + b[0] * .5, b[0] * .4, .45), (x + b[1] * .6, 0, 1.0), (x + b[1], b[2] * .6, L)]
        p = np.array(pts)
        d = unit(p[-1] - p[-2])
        broken = (not bent and i == 2)
        ir.append(bar(pts, [.012, .0145, .0145, .013], i, square=True, twist=(0, 540)[i % 2], sub=30 if i % 2 else 14))
        if not broken:                                                   # pickets end as upturned nails: collar, head, point
            ir.append(bar([p[-1] - d * .16, p[-1] - d * .13, p[-1] - d * .10], [.018, .030, .020], i + 20, square=True, sub=5))
            ir.append(bar([p[-1] - d * .09, p[-1] - d * .06, p[-1]], [.020, .024, .003], i + 40, square=True, sub=5))
    for i in range(n - 1):                                               # hoops between the pickets
        if i in (3, 6) or (bent and i in (4, 5)):
            continue
        x = -1 + (i + 1) * 2 / n
        ir.append(bar([(x - .105, lean(x) * .9, top - .06 + sag(x)), (x - .07, lean(x) * .95, top + .03 + sag(x)), (x, lean(x), top + .065 + sag(x)), (x + .07, lean(x) * .95, top + .03 + sag(x)), (x + .105, lean(x) * .9, top - .06 + sag(x))], .0085, i, sub=12, seg=6))
    k.add('iron', ir, 1900 if not bent else 1800, sharp=42)
    rag = [(.30, lean(.30) - .02, 1.10 + sag(.3)), (.36, lean(.3) - .03, 1.12 + sag(.3)), (.44, lean(.4) - .02, 1.10 + sag(.4))]
    cl = S.cloth('rag', [rag, [(x + .01, y - .02, z - .16) for x, y, z in rag], [(x * .94 + .02, y - .015, z - .40) for x, y, z in rag]], res=(40, 60), folds=3, fold_amp=.012, torn=.4, rips=3, thick=.010, seed=5, mat=m.linen_dk if bent else m.ox_dk)
    k.add('rag', cl, 130, texel=.8, sharp=None)
    if bent:
        k.add('fallen', [bar([(.42, -.10, .02), (.80, -.17, .03), (1.0, -.13, .02)], [.014, .014, .012], 3, square=True)], 40, sharp=None)
    else:                                                                # a small bell on a wire
        k.add('bell', [S.lathe('b', [(.005, 0), (.022, -.004), (.031, -.03), (.036, -.065), (.058, -.10), (.053, -.103)], 20, loc=(-.33, -.028, 1.02), mat=m.bronze_s), bar([(-.33, -.018, 1.12), (-.33, -.028, 1.02)], .005, 1, seg=5)], 110, texel=1.2)


@piece('fence_post', 'organic', 4)
def fence_post(k):
    st = [S.box('f', (0, 0, .06), (.30, .30, .22)), S.box('s', (0, 0, .85), (.225, .225, 1.5), taper=.93), S.box('c', (0, 0, 1.62), (.30, .30, .10)), S.box('c2', (0, 0, 1.70), (.24, .24, .08), taper=.75)]
    o = fused(st, .010, 5, .8, .42, 60, 'post', m.slate)
    k.add('post', o, 760)
    b = S.lathe('b', [(.012, 2.0), (.05, 1.985), (.066, 1.93), (.078, 1.82), (.115, 1.755), (.12, 1.73), (.001, 1.74)], 30, .004, 3, mat=m.bronze)
    k.add('bell', rough(b, .007, .002, 12, 2, 4), 240, texel=1.2)
    ir = [S.nail('n', (.11 * s, -.125, z), (0, 1, 0), .06, .022, seed=i, mat=m.iron) for i, (s, z) in enumerate(((0, 1.25), (0, .45)))]
    ir += [hoop(.135, z, .03, .012, seg=4, start=45, wob=0, mat=m.iron) for z in (1.25, .45)]
    k.add('iron', ir, 130)
    c = Candles(k)
    c.pool((.02, -.03, 1.735), .10, 4, h=.02)
    c.wax.append(S.wax_drips('w', [(-.08, -.155, 1.67), (-.03, -.156, 1.67), (.05, -.156, 1.67), (.155, -.06, 1.67)], (.10, .42), (.012, .02), 5))
    c.finish(tris=190, vx=.007, mat=m.wax_dk)


@piece('bell_fallen', 'craft', 9, stretch=.3)
def bell_fallen(k):
    """The great bell of the abbey: it came down with its yoke, split, and still wears its chains."""
    prof = [(.05, 1.46), (.16, 1.455), (.30, 1.41), (.36, 1.32), (.40, 1.10), (.45, .80), (.53, .50), (.66, .24), (.80, .07), (.835, .0)]
    b = S.lathe('bell', prof, 72, .012, 3, thick=.075, mat=m.bronze)
    K.remesh(b, .0155)
    for z, w, h in ((.10, .018, .016), (.20, .012, .012), (.46, .012, .012), (1.16, .012, .012), (1.24, .012, .010)):
        S.deform(b, lambda p, n, z=z, w=w, h=h: p + n * (np.exp(-((p[:, 2] - z) / w) ** 2) * h * (np.linalg.norm(p[:, :2], axis=1) > .30))[:, None])

    def script(p, n):                                                    # worn letters in the waist band
        a = np.arctan2(p[:, 1], p[:, 0])
        band = (np.abs(p[:, 2] - .33) < .055) & (np.einsum('ij,ij->i', p[:, :2], n[:, :2]) > 0)
        u = a * 9.5
        ch = np.sin(u * 3.1) * .6 + np.sin(u * 7.3 + 1) * .5 + np.sin(p[:, 2] * 95 + np.floor(u * 1.4) * 2.1) * .6
        return p + n * (band * (ch > .25) * .010)[:, None]
    S.deform(b, script)
    K.dent(b, 16, (.08, .2), .10, 4)
    cr = [(.95, -.05, -.05), (.80, -.06, .12), (.62, .02, .36), (.52, -.04, .60), (.47, .05, .84), (.42, .0, 1.0)]
    wedge = S.extrude('cr', [(-.05, -.3), (.05, -.3), (.05, .3), (-.05, .3)], [(x, y - .15, z) for x, y, z in cr], scale=[1.5, 1.15, .85, .6, .35, .05], sub=30)
    K.displace(wedge, .03, 9, 2, 5, vector=True)
    chunk = S.ball('ck', (.70, .42, -.02), (.20, .17, .13), (0, 0, 30), 14)
    K.displace(chunk, .06, 6, 2, 6, vector=True)
    K.boolean(b, [wedge, chunk])
    crown = [S.tube('ca', [(math.cos(a) * .12, math.sin(a) * .12, 1.42), (math.cos(a) * .15, math.sin(a) * .15, 1.56), (0, 0, 1.66)], [.036, .033, .036], seg=10, mat=m.bronze) for a in np.arange(4) * math.pi / 2]
    c = K.fuse(crown, .012, 'crown', 1, m.bronze)
    T = lambda o: S.place(S.place(o, (0, 0, -.72)), (0, .02, .80), (68, 0, 24))
    k.add('bell', T(b), 1900, texel=1.15, cage=.045, sharp=60)
    k.add('crown', T(c), 220)
    clap = [bar([(.0, 0, 1.30), (.10, .02, .7), (.26, .0, .22)], [.03, .034, .045], 2, sub=12), S.ball('ball', (.28, 0, .10), (.105, .105, .13), mat=m.iron), S.tube('fl', [(.30, 0, .02), (.33, 0, -.14)], [.05, .035], mat=m.iron)]
    k.add('clapper', [T(o) for o in clap], 260, sharp=None)
    yoke = [beam((-.62, .80, .16), (.55, .88, .95), (.17, .20), 5, dark=True, ends=(.10, .24), wear=2)]
    k.add('yoke', yoke, 170)
    k.add('straps', [hoop(.16, 0, .06, .02, seg=4, start=45, loc=(x, y, z), rot=(0, 56, 4), wob=0, seed=i) for i, (x, y, z) in enumerate(((-.25, .825, .41), (.18, .855, .70)))], 90)
    ch = [(.30, .82, .80), (.62, .55, .70), (.86, .10, .30), (.80, -.35, .05), (.42, -.86, .04), (-.05, -.93, .04), (-.42, -.80, .035)]
    k.add('chain', S.chain('ch', ch, .115, .021, ring=10, mat=m.iron_dk), 760, texel=.7, sharp=None)
    k.add('shard', S.place(S.plate('sh', [(-.16, -.09), (.10, -.12), (.17, .02), (.06, .12), (-.12, .10)], .055, .012, curl=(1.4, 0), seed=3, mat=m.bronze), (.72, -.62, .05), (74, 0, 40)), 120)


@piece('organ_pipes', 'craft', 12, stretch=.25)
def organ_pipes(k):
    """A choir that rusted open-mouthed: ranks of pipes, some torn out, on a case nailed shut."""
    r = S.rng(6)
    W, D = 2.94, .86
    case = [S.box('b', (0, .02, .06), (W, D, .14)), S.box('c', (0, .10, .56), (2.76, .62, .95)), S.box('t', (0, .08, 1.06), (2.92, .74, .10)), S.box('ks', (0, -.24, .74), (1.12, .34, .08))]
    for x in (-1.36, -.62, .62, 1.36):
        case.append(S.box('p', (x, -.23, .55), (.12, .10, .98)))
    K.boolean(case[1], [S.box('pn', (x, -.23, .55), (.56, .09, .66)) for x in (-.99, .99)] + [S.box('kn', (0, -.23, .42), (1.0, .30, .52))])
    cs = K.fuse(case, .0145, 'case', 1, m.wooddz)
    K.displace(cs, .005, 26, 3, 3, 'ridged', stretch=(1, 1, .06))
    K.displace(cs, .014, 1.6, 2, 4, vector=True)
    K.chip(cs, 70, (.02, .06), .4, 5)
    k.add('case', cs, 1100)
    k.add('keys', [S.place(S.box('key', (0, 0, 0), (.028, .20, .025), mat=m.bone if i % 5 else m.wooddy), (-.48 + i * .0335, -.30, .79 - (.018 if i in (6, 7, 19) else 0) + r.normal(0, .003)), (r.normal(0, 1.5), 0, r.normal(0, 1))) for i in range(30) if i not in (11, 12, 24)], 324, texel=.8)
    pipes, rings = [], []
    n = 15
    for i in range(n):
        x = -1.32 + i * 2.64 / (n - 1)
        u = abs(i - 7) / 7
        L = 1.75 + 1.62 * u ** 1.2 + r.normal(0, .03)
        R = .062 + .030 * u
        y = -.12 + (.05 if i % 2 else 0)
        z0 = 1.08
        if i == 4:                                                       # torn out: a stump with a ragged rim
            L = .55
        lean = np.array([0, 0]) if i not in (9, 10) else np.array([.22, -.05]) * (1 if i == 9 else 1.25)
        top = np.array([x + lean[0], y + lean[1], z0 + L])
        o = S.tube('pipe', [(x, y, z0 - .03), (x, y, z0 + .20), (x + lean[0] * .3, y + lean[1] * .3, z0 + .28 + (L - .28) * .5), top], [(.028, .028), (R, R), (R, R), (R * 1.03, R * 1.03)], seg=22, sub=46, caps=False, mat=m.bronze)
        S.solidify(o, .014, -1)
        K.remesh(o, .0105)
        K.dent(o, 5 if i != 10 else 12, (.05, .12), .16, i)
        mouth = S.box('m', (x, y - R, z0 + .30), (R * 1.25, R * 1.1, .085))
        cut = [mouth]
        if i in (4, 8, 12):
            j = S.ball('j', tuple(top + (R * .6, -R * .4, .0)), (R * 1.3, R * 1.2, R * 2.4), (20, 30, 0), 14)
            K.displace(j, .05, 11, 2, i, vector=True)
            cut.append(j)
        K.boolean(o, cut)
        pipes.append(o)
        for s in (-1, 1):
            rings.append(S.box('ear', (x + s * R * .72, y - R * .92, z0 + .30), (.012, .05, .13), mat=m.bronze))
        if i not in (4,):
            rings.append(hoop(R + .006, 0, .035, .012, loc=(top[0], top[1], top[2] - .02), seg=20, wob=.002, seed=i, mat=m.bronze_s))
    k.add('pipes', pipes, 3000, sharp=60, cage=.02)
    k.add('trim', rings, 640, texel=.8)
    # a rail holds the ranks, a second one has broken
    rails = [beam((-1.44, -.255, 2.05), (1.44, -.25, 2.03), (.05, .10), 5, dark=True, up=(0, -1, 0)), beam((-1.44, -.25, 2.86), (-.55, -.25, 2.84), (.05, .09), 6, dark=True, ends=(0, .2), up=(0, -1, 0)), beam((.95, -.25, 2.62), (1.44, -.25, 2.86), (.05, .09), 7, dark=True, ends=(.2, 0), up=(0, -1, 0))]
    k.add('rails', rails, 260)
    for s in (-1, 1):                                                    # towers of the case with finials
        t = K.fuse([S.box('t', (s * 1.43, .10, 2.55), (.10, .46, 3.0)), S.box('c', (s * 1.43, .10, 4.08), (.17, .54, .10)), S.lathe('f', [(.07, 4.1), (.045, 4.18), (.075, 4.26), (.03, 4.36), (.012, 4.5), (.001, 4.5)], 14, loc=(s * 1.43, .06, 0))], .0135, 'tower', 1, m.wooddz)
        K.displace(t, .006, 26, 3, 9 + s, 'ridged', stretch=(1, 1, .06))
        K.displace(t, .02, 1.2, 2, 14 + s, vector=True)
        K.chip(t, 40, (.02, .05), .4, 15 + s)
        k.add(f'tower{s}', t, 330)
    ch = [(-1.40, -.20, 3.0), (-1.0, -.32, 2.42), (-.45, -.34, 2.28), (.10, -.34, 2.52), (.55, -.32, 2.30), (1.0, -.30, 2.36), (1.42, -.22, 3.05)]
    k.add('chain', S.chain('ch', ch, .10, .017, ring=8, seg=5, mat=m.iron), 900, texel=.6, sharp=None)
    k.add('nails', [S.nail('n', (x, -.33, z), (0, 1, 0), .16, .04, seed=i, mat=m.iron) for i, (x, z) in enumerate(((-1.18, .72), (-.80, .40), (.82, .74), (1.17, .36), (-1.36, .96), (1.36, .95)))], 180, sharp=None)
    k.add('slats', [beam((-1.36, -.26, .33), (-.64, -.27, .78), (.11, .03), 11, up=(0, -1, 0), ends=(.05, .06)), beam((.64, -.265, .62), (1.38, -.265, .44), (.11, .03), 12, up=(0, -1, 0), ends=(.05, .06))], 130)
    c = Candles(k)
    for i, (x, y, h) in enumerate(((-.74, -.25, .10), (-.82, -.20, .06), (.73, -.24, .07))):
        c.add((x, y, 1.105), .032, h, i, lit=False, long=(.1, .4))
    c.pool((-.77, -.23, 1.10), .10, 3, h=.02)
    c.wax.append(S.wax_drips('w', [(x, -.285, 1.09) for x in (-.70, -.76, -.84, .70, .76)], (.12, .6), (.012, .022), 5))
    c.finish(tris=420, vx=.0085, mat=m.wax_dk)


@piece('weapon_rack', 'craft', 6, stretch=.25)
def weapon_rack(k):
    fr = []
    for s in (-1, 1):
        fr.append(beam((s * .74, .02, 0), (s * .74, .04, 1.30), .085, 3 + s, dark=True, ends=(0, .03)))
        fr.append(beam((s * .74, -.24, .03), (s * .74, .24, .03), (.09, .07), 6 + s, dark=True, up=(0, 0, 1)))
        fr.append(beam((s * .74, -.18, .06), (s * .74, .0, .42), (.05, .05), 9 + s, dark=True, up=(s, 0, 0)))
    fr += [beam((-.79, .02, .36), (.79, .02, .35), (.085, .06), 12, up=(0, -1, 0)), beam((-.79, .0, 1.10), (.79, .02, 1.07), (.10, .07), 13, up=(0, -1, 0)), beam((-.72, -.14, .10), (.72, -.14, .10), (.14, .04), 14, up=(0, 0, 1))]
    k.add('frame', fr, 820)
    a = []
    lean = lambda x, dx=0: (np.array([x, -.15, .12]), np.array([x + dx, -.045, 1.12]))
    # spear, glaive, nail-studded club, sword, and one empty place
    p, q = lean(-.56, .03)
    d = unit(q - p)
    a += [bar([p, q + d * .20], .015, 1, mat=m.woodz, sub=8), S.place(S.plate('sp', [(-.012, -.05), (.012, -.05), (.04, .05), (.028, .13), (0, .25), (-.028, .13), (-.04, .05)], .012, .005, wobble=.002, mat=m.steel), tuple(q + d * .20), (-6, 1.5, 12))]
    p, q = lean(-.28, -.05)
    d = unit(q - p)
    a += [bar([p, q + d * .10], .017, 2, mat=m.wooddz, sub=8), S.place(S.plate('gl', [(-.02, -.06), (.02, -.06), (.03, .06), (.10, .16), (.07, .30), (.0, .38), (.02, .22), (-.03, .10)], .014, .006, wobble=.002, mat=m.steel), tuple(q + d * .10), (-6, -3, -15))]
    p, q = lean(.05, .02)
    a += [bar([p, p + (q - p) * .55, q + (0, 0, .10)], [.018, .022, .045], 3, mat=m.wooddz, sub=10)] + [S.nail('n', q + (0, 0, z) + .075 * np.array([math.cos(w), math.sin(w), 0]), (-math.cos(w), -math.sin(w), 0), .10, .016, seed=i, mat=m.iron) for i, (w, z) in enumerate(((-2.6, -.10), (-1.4, -.03), (-.3, -.10), (-2.0, .06), (-.8, .06), (.6, 0), (2.4, 0)))]
    p, q = np.array([.36, -.155, .12]), np.array([.33, -.05, 1.05])
    a += [S.place(S.plate('sw', [(-.035, .98), (.035, .98), (.030, .15), (0, 0), (-.030, .15)], .012, .007, wobble=.002, mat=m.steel), tuple(p), (-6.4, -1.8, 0)), bar([q + (-.13, -.0, .02), q + (.13, 0, .02)], .014, 5, square=True), bar([q, q + (0, .01, .20)], .014, 6, mat=m.leather), S.ball('pm', q + (0, .012, .22), .026, seg=10, mat=m.bronze_s)]
    k.add('arms', a, 1050, sharp=42, texel=1.1)
    # a coffin-lid shield leans at the side
    sh = S.plate('sh', [(-.17, .84), (.17, .84), (.27, .60), (.16, 0), (-.16, 0), (-.27, .60)], .04, .010, curl=(1.0, 0), wobble=.006, seed=5, mat=m.wooddz)
    rim = bar([(-.16, 0, 0), (-.27, 0, .60), (-.17, 0, .84), (.17, 0, .84), (.27, 0, .60), (.16, 0, 0), (-.16, 0, 0)], .016, 8, square=True, sub=44)
    p_ = co(rim)
    p_[:, 1] += -.012 + p_[:, 0] ** 2 * .5
    set_co(rim, p_)
    bs = S.lathe('bs', [(.075, 0), (.07, .02), (.03, .05), (.001, .055)], 20, loc=(0, -.02, .56), rot=(90, 0, 0), mat=m.bronze_s)
    k.add('shield', [S.place(o, (.60, -.13, .13), (-11, 0, 5)) for o in (sh, rim, bs)], 420)
    k.add('bolts', [S.nail('n', (s * .74, -.045, z), (0, 1, 0), .05, .02, seed=i, mat=m.iron) for i, (s, z) in enumerate(((1, .36), (-1, .36), (1, 1.08), (-1, 1.1)))], 80, sharp=None)


def open_book(c, rot, w=.44, d=.30, seed=0):
    """Open book: two curved page blocks on a leather cover. c = middle of the spine underside."""
    v = []
    n = 9
    t = np.linspace(-1, 1, 2 * n + 1)
    out = []
    zt = lambda u: .030 * np.abs(u) ** .4 * (1 - .55 * np.abs(u) ** 2) + .016
    top = [(u * w / 2, float(zt(u))) for u in t]
    o = [(x, z) for x, z in top] + [(w / 2, .008), (-w / 2, .008)]
    pr = [(x, y, z) for y in (-d / 2, d / 2) for x, z in o]
    k_ = len(o)
    f = [tuple(range(k_)), tuple(range(2 * k_ - 1, k_ - 1, -1))] + [(i, k_ + i, k_ + (i + 1) % k_, (i + 1) % k_) for i in range(k_)]
    b = S._fix(mg.util.new_obj('pages', pr, f, m.paper))
    K.remesh(b, .006)
    lines = lambda p, nn: p - nn * ((nn[:, 2] > .6) * (np.mod(p[:, 1], .021) < .008) * (np.abs(np.abs(p[:, 0]) - w / 4) < w * .19) * (np.abs(p[:, 1]) < d * .40) * .0018)[:, None]
    S.deform(b, lines)
    out.append(b)
    out.append(S.box('cover', (0, 0, .004), (w + .03, d + .025, .012), mat=m.leather))
    return [S.place(o, c, rot) for o in out]


@piece('book_stand', 'craft', 4, stretch=.25)
def book_stand(k):
    ft = [beam((0, 0, .06), (math.cos(a) * .27, math.sin(a) * .22, .035), (.09, .075), 3 + i, dark=True, ends=(0, 0)) for i, a in enumerate((-2.5, -.64, 1.57))]
    k.add('feet', ft, 240)
    post = S.lathe('post', [(.085, .05), (.085, .12), (.05, .17), (.042, .34), (.062, .44), (.075, .50), (.05, .56), (.040, .78), (.06, .90), (.10, .955), (.001, .96)], 12, mat=m.wooddz)
    K.remesh(post, .0075)
    K.displace(post, .005, 24, 3, 4, 'ridged', stretch=(1, 1, .08))
    k.add('post', post, 340)
    tilt = (32, 0, 0)
    c = np.array([0, -.01, .985])
    desk = [S.place(o, c, tilt) for o in (board((-.29, 0, 0), (.29, 0, 0), .42, .032, seed=9, vx=.009), board((-.29, -.215, .03), (.29, -.215, .03), .075, .028, (0, -1, 0), 10, dark=True, vx=.008), board((-.285, .0, -.03), (-.285, .001, -.029), .05, .03, seed=2, vx=.009))]
    k.add('desk', desk[:2], 260)
    k.add('book', open_book(tuple(c + (0, -.005, .018)), tilt), 300, texel=1.25)
    # chained like every book of the choir, a nail as the reading mark
    sd = lambda x, y, z: np.array(S.co(S.place(mg.util.new_obj('p', [(x, y, z)], []), c, tilt))[0]) if hasattr(S, 'co') else c
    ch = [(.24, -.17, .93), (.30, -.18, .80), (.24, -.16, .60), (.12, -.10, .50), (.06, -.07, .46)]
    k.add('chain', S.chain('ch', ch, .040, .007, ring=8, seg=5, mat=m.iron), 420, texel=.6, sharp=None)
    k.add('ribbon', S.cloth('rb', [[(.015, -.14, .955), (.03, -.14, .955), (.045, -.14, .955)], [(.017, -.215, .90), (.032, -.217, .90), (.047, -.215, .90)], [(.02, -.225, .74), (.035, -.23, .73), (.05, -.225, .74)]], res=(10, 26), folds=1, fold_amp=.004, torn=.1, rips=0, thick=.006, seed=2, mat=m.ox), 40, sharp=None)
    k.add('nails', [S.nail('n', (s * .26, -.205, .905), (0, 1, -.4), .04, .013, seed=i, mat=m.iron) for i, s in enumerate((-1, 1))], 40, sharp=None)
    cc = Candles(k)
    cc.pool((-.20, .15, 1.09), .06, 2, h=.02)
    cc.wax.append(S.wax_drips('w', [(-.22, .10, 1.08), (-.17, .11, 1.08), (-.25, .13, 1.08), (-.30, .12, 1.07)], (.06, .2), (.009, .013), 5))
    cc.wax.append(S.candle('cs', (-.20, .15, 1.075), .026, .10, 5, 4))
    cc.finish(tris=170, vx=.0055, mat=m.wax_dk)


@piece('table', 'craft', 6)
def table(k):
    r = S.rng(4)
    tp = [board((-.89 + r.uniform(0, .03), -.33 + i * .22, .735), (.89 - r.uniform(0, .03), -.33 + i * .22, .735 + r.normal(0, .003)), .212, .052, seed=30 + i, vx=.012, ends=(0, .03 if i == 1 else 0), wear=2) for i in range(4)]
    k.add('top', tp, 560, texel=1.1)
    fr = []
    for s in (-1, 1):
        fr.append(beam((s * .70, -.36, 0), (s * .70, .28, .70), (.10, .07), 5 + s, dark=True, up=(s, 0, 0)))
        fr.append(beam((s * .70, .36, 0), (s * .70, -.28, .70), (.10, .07), 8 + s, dark=True, up=(s, 0, 0)))
        fr.append(beam((s * .70, -.40, .69), (s * .70, .40, .69), (.09, .05), 11 + s, dark=True, up=(0, 0, 1)))
    fr.append(beam((-.80, 0, .35), (.80, 0, .35), (.10, .06), 15, dark=True, up=(0, -1, 0)))
    k.add('frame', fr, 520)
    z = .763
    c = Candles(k)
    c.add((.50, .10, z), .036, .085, 3, drips=7)
    c.add((.42, .17, z), .028, .045, 5, lit=False)
    c.pool((.47, .12, z), .11, 3, h=.016)
    c.wax.append(S.wax_drips('w', [(.60, -.442, z), (.55, -.443, z)], (.08, .2), (.010, .014), 2))
    c.finish(tris=280, vx=.0065)
    # work left in the middle: a bowl of nails, a small bell, a knife, bread gone to stone
    bowl = S.lathe('bw', [(.05, 0), (.10, .02), (.125, .065)], 28, .005, 2, thick=.012, loc=(-.30, -.12, z), mat=m.clay)
    k.add('bowl', bowl, 200)
    k.add('nails', [S.nail('n', (-.30 + .06 * math.cos(a), -.12 + .06 * math.sin(a), z + .05 + .012 * (i % 3)), (-math.cos(a + .6), -math.sin(a + .6), .12), .13, .016, seed=i, mat=m.iron) for i, a in enumerate(np.linspace(0, 5.5, 7))] + [S.nail('m', (.02 + .09 * i, -.20 + .05 * i, z + .012), (1, .5 - i, 0), .12, .016, seed=i + 9, mat=m.iron) for i in range(3)], 420, sharp=None)
    b = S.lathe('b', [(.012, .15), (.045, .142), (.058, .10), (.066, .05), (.095, .008), (.10, 0), (.001, .01)], 28, .002, 3, loc=(-.60, .12, z), mat=m.bronze_s)
    k.add('bell', [b, S.tube('h', [(-.60, .12, z + .14), (-.60, .12, z + .20)], [.014, .018], mat=m.woodz)], 180, texel=1.2)
    k.add('cloth', S.cloth('cl', [[(.62, .36, z + .012), (.80, .33, z + .014), (.86, .30, z + .012)], [(.60, .05, z + .014), (.78, .02, z + .016), (.90, .0, z + .010)], [(.62, -.18, z + .012), (.80, -.2, z + .012), (.925, -.12, z - .06)], [(.64, -.28, z + .010), (.82, -.32, z + .008), (.93, -.18, z - .24)]], res=(50, 60), folds=3, fold_amp=.010, torn=.15, rips=2, thick=.012, seed=3, mat=m.linen_dk), 200, sharp=None)


@piece('chest', 'craft', 7)
def chest(k):
    W, D, H = 1.04, .64, .745
    r = S.rng(5)
    b = []
    for s in (-1, 1):
        for i in range(4):
            z = .075 + .168 * (i + .5)
            b.append(board((-W / 2, s * (D / 2 - .02), z), (W / 2, s * (D / 2 - .02), z + r.normal(0, .003)), .160, .042, (0, s, 0), 10 + i * 3 + s, vx=.0105))
            b.append(board((s * (W / 2 - .02), -D / 2 + .03, z), (s * (W / 2 - .02), D / 2 - .03, z + r.normal(0, .003)), .160, .042, (s, 0, 0), 40 + i * 3 + s, vx=.0105))
    b.append(board((-W / 2 + .03, 0, .10), (W / 2 - .03, 0, .10), D - .06, .03, seed=77, dark=True, vx=.014))
    k.add('boards', b, 700, voxel=.013)
    ir = []
    for x in (-.40, 0, .40):                                             # straps over front, underside of the rim and back
        for s in (-1, 1):
            ir.append(S.plate('st', [(-.045, 0), (.045, 0), (.05, .30), (.045, .70), (-.045, .70), (-.05, .30)], .014, .007, wobble=.004, seed=int(9 + x * 10 + s), loc=(x, s * (D / 2 + .008), .035), mat=m.iron))
            ir.append(bar([(x, s * (D / 2 + .012), .72), (x, s * (D / 2 - .03), .748)], .022, 3, square=True, sub=4))
    for sx in (-1, 1):
        for sy in (-1, 1):
            ir.append(S.box('cn', (sx * (W / 2 - .025), sy * (D / 2 - .012), .38), (.075, .07, .70), mat=m.iron))
            ir.append(S.ball('ft', (sx * (W / 2 - .05), sy * (D / 2 - .04), .035), (.055, .055, .04), seg=12, mat=m.iron_dk))
        ir.append(S.tube('hd', [(sx * (W / 2 + .012), -.11, .50), (sx * (W / 2 + .045), -.10, .42), (sx * (W / 2 + .045), .10, .42), (sx * (W / 2 + .012), .11, .50)], .014, seg=8, sub=16, mat=m.iron))
    ir.append(S.box('rimf', (0, -D / 2 + .012, .725), (W + .02, .055, .045), mat=m.iron))
    ir.append(S.box('rimb', (0, D / 2 - .012, .725), (W + .02, .055, .045), mat=m.iron))
    for s in (-1, 1):
        ir.append(S.box('rims', (s * (W / 2 - .01), 0, .725), (.055, D, .045), mat=m.iron))
    for i, o in enumerate(ir):
        if len(o.data.vertices) < 20:
            rough(o, .0085, .002, 12, i, 3)
    k.add('iron', ir, 1050, sharp=42)
    nn = [S.nail('n', (x + dx, -D / 2 - .022, z), (0, 1, 0), .03, .016, seed=i, mat=m.iron_dk) for i, (x, z) in enumerate([(x, z) for x in (-.40, .40) for z in (.14, .36, .60)]) for dx in (0,)]
    k.add('nails', nn, 120, sharp=None)
    # the lock is a bell-shaped plate with a nail through its hasp
    lk = S.plate('lk', [(x * .52, z * .52) for x, z in [(-.10, .28), (.10, .28), (.15, .10), (.16, -.08), (.24, -.22), (-.24, -.22), (-.16, -.08), (-.15, .10)]], .022, .006, wobble=.002, seed=3, loc=(0, -D / 2 - .028, .50), mat=m.bronze_s)
    k.add('lock', [lk, S.tube('kh', [(0, -D / 2 - .042, .485), (0, -D / 2 - .042, .455)], [.012, .008], seg=8, mat=m.void), S.nail('hp', (-.075, -D / 2 - .05, .635), (1, 0, -.08), .16, .02, seed=4, mat=m.iron), S.tube('st', [(0, -D / 2 - .02, .66), (0, -D / 2 - .06, .645), (0, -D / 2 - .06, .60), (0, -D / 2 - .02, .59)], .012, seg=7, sub=14, mat=m.iron)], 260, texel=1.25)
    # hoard under a cloth: visible once the lid swings back
    fl = S.box('fill', (0, 0, .50), (W - .09, D - .09, .08), cuts=4, mat=m.ox_dk)
    K.remesh(fl, .014)
    K.displace(fl, .05, 3.2, 3, 4, mask=lambda p, n: (p[:, 2] > .5) * 1.0)
    K.displace(fl, .010, 9, 3, 5, 'ridged')
    k.add('fill', fl, 180, texel=.8, sharp=None)
    co_ = []
    for i in range(46):
        a, d = r.uniform(0, 6.28), math.sqrt(r.random())
        co_.append(S.place(S.lathe('co', [(.023, 0), (.024, .003), (.023, .006), (.001, .006)], 9, smooth_profile=False, mat=m.gold), (.12 + math.cos(a) * d * .28, math.sin(a) * d * .19, .565 + .05 * (1 - d) + r.uniform(-.004, .006)), (r.normal(0, 22), r.normal(0, 22), 0)))
    co_.append(S.place(S.lathe('cup', [(.04, 0), (.012, .02), (.012, .07), (.045, .10), (.05, .15)], 14, thick=.006, mat=m.gold), (-.22, .03, .56), (28, -24, 0)))
    co_.append(S.lathe('b', [(.008, .11), (.03, .105), (.04, .07), (.046, .03), (.066, 0), (.001, .005)], 16, loc=(-.10, -.12, .555), rot=(0, 26, 0), mat=m.bronze_s))
    k.add('gold', co_, 760, texel=.7, sharp=None)


@piece('chest_lid', 'craft', 5)
def chest_lid(k):
    """Pivot = middle of the lower rim: the engine lays it on the chest and swings it around its back edge."""
    W, D, H = 1.06, .66, .27
    pr = lambda f, g=0: (-(D / 2 - .02 + g) * math.cos(f), .035 + (H - .035 + g) * math.sin(f) ** .85 if 0 < f < math.pi else .035)
    b = []
    n = 6
    for i in range(n):
        f0, f1 = math.pi * i / n, math.pi * (i + 1) / n
        p, q = np.array(pr(f0)), np.array(pr(f1))
        mid, ln = (p + q) / 2, np.linalg.norm(q - p)
        nr = np.array([-(q - p)[1], (q - p)[0]])
        up = (0, nr[0], nr[1]) if nr[1] > 0 or (nr[0] * mid[0] > 0) else (0, -nr[0], -nr[1])
        b.append(board((-W / 2 + .01, mid[0], mid[1]), (W / 2 - .01, mid[0], mid[1]), ln + .006, .034, up, 50 + i, vx=.010))
    for s in (-1, 1):
        o = [pr(f, -.02) for f in np.linspace(0, math.pi, 15)]
        e = _slab([(s * (W / 2 - .035) + t, y, z) for t in (-.018, .018) for y, z in o], len(o))
        set_mat(e, m.wooddy)
        b.append(rough(e, .010, .003, 14, 3 + s))
    k.add('boards', b, 520, voxel=.013)
    ir = []
    for x in (-.40, 0, .40):
        pts = [(x, *pr(f, .014)) for f in np.linspace(.02, math.pi - .02, 15)]
        ir.append(S.tube('st', pts, np.tile([1.0, 1.0], (15, 1)), sub=24, up=(1, 0, 0), section=np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (.016, .095), mat=m.iron))
    for o in ir:
        p = co(o)
        if np.ptp(p[:, 0]) > .3:
            raise ValueError('strap turned the wrong way')
    ir += [S.box('r', (0, s * (D / 2 - .012), .025), (W, .05, .05), mat=m.iron) for s in (-1, 1)] + [S.box('r', (s * (W / 2 - .015), 0, .025), (.05, D - .03, .05), mat=m.iron) for s in (-1, 1)]
    for i, o in enumerate(ir):
        rough(o, .0085, .002, 12, i, 5)
    k.add('iron', ir, 760, sharp=42)
    nn = []
    for x in (-.40, 0, .40):
        for f in (.45, 1.05, math.pi / 2, 2.1, 2.7):
            y, z = pr(f, .030)
            y0, z0 = pr(f, 0)
            nn.append(S.nail('n', (x, y, z), (0, y0 - y, z0 - z), .03, .018, seed=int(f * 9), mat=m.iron_dk))
    k.add('nails', nn, 300, sharp=None)
    c = Candles(k)                                                       # somebody prayed over it
    c.pool((.20, -.02, .272), .07, 3, h=.014)
    c.wax.append(S.wax_drips('w', [(.18, -.12, .255), (.23, -.15, .245), (.21, .10, .26)], (.03, .08), (.010, .014), 2))
    c.finish(tris=90, vx=.006, mat=m.wax_dk)


def _slab(pts, n):
    f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)]
    return S._fix(mg.util.new_obj('slab', pts, f))


@piece('anvil', 'craft', 6, stretch=.25)
def anvil(k):
    """Ash anvil: heavy, sway-backed, on a stump bound with iron, in the ash of what it has eaten."""
    st = S.lathe('st', [(.37, -.02), (.345, .10), (.325, .36), (.33, .46), (.001, .465)], 44, .018, 4, mat=m.wooddz)
    K.remesh(st, .0125)
    K.displace(st, .014, 12, 3, 4, 'ridged', stretch=(1, 1, .10))
    K.chip(st, 18, (.03, .08), .4, 5)
    k.add('stump', S.place(st, (-.12, 0, 0)), 520)
    k.add('bands', [hoop(.342, z, .05, .014, loc=(-.12, 0, 0), seg=40, wob=.006, seed=i, mat=m.iron) for i, z in enumerate((.13, .38))], 380, sharp=40)
    body = [S.box('b1', (-.12, 0, .505), (.52, .36, .10)), S.box('b2', (-.12, 0, .60), (.34, .22, .16), taper=.84), S.box('b3', (-.12, 0, .74), (.30, .19, .16), taper=1.35), S.box('face', (-.17, 0, .885), (.66, .255, .19)), S.box('heel', (-.47, 0, .92), (.16, .20, .11)),
            S.tube('horn', [(.10, 0, .905), (.30, 0, .925), (.47, 0, .955), (.60, 0, .985)], [(.115, .085), (.085, .068), (.050, .045), (.012, .012)], seg=18, sub=18, up=(0, 0, 1))]
    an = K.fuse(body, .0095, 'anvil', 2, m.iron_dk)
    S.deform(an, lambda p, n: p - np.outer(np.clip(1 - ((p[:, 0] + .20) / .26) ** 2, 0, 1) * (p[:, 2] > .92) * .018, (0, 0, 1)))    # worn hollow
    K.dent(an, 34, (.03, .08), .14, 6)
    K.chip(an, 26, (.012, .035), .4, 7)
    K.displace(an, .003, 16, 3, 8)
    k.add('anvil', an, 820, texel=1.2)
    k.add('nails', [S.nail('n', (-.12 + sx * .22, sy * .15, .575), (0, 0, -1), .08, .026, seed=i, mat=m.iron) for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1)))], 110, sharp=None)
    # hammer across the face, tongs against the stump
    hm = [bar([(-.42, -.14, 1.00), (-.10, -.02, .995), (.14, .05, 1.00)], .017, 3, mat=m.woodx, sub=10), S.place(S.box('hh', (0, 0, 0), (.085, .19, .085), mat=m.steel), (-.36, -.12, 1.01), (0, 0, 20))]
    rough(hm[1], .007, .002, 12, 4, 6)
    k.add('hammer', hm, 200, texel=1.2)
    tg = []
    for s in (-1, 1):
        tg.append(bar([(-.55 + s * .035, -.36, .02), (-.50 + s * .02, -.30, .32), (-.47 - s * .012, -.26, .50), (-.46 - s * .035, -.25, .58), (-.455 - s * .008, -.245, .66)], [.010, .012, .014, .013, .010], s + 4, square=True, sub=16, mat=m.iron))
    k.add('tongs', tg, 150, sharp=None)
    # quench trough: a split bell full of black water
    tb = S.lathe('tb', [(.17, .02), (.20, .06), (.215, .20), (.235, .33)], 30, .008, 4, thick=.022, loc=(.46, -.12, 0), mat=m.woodz)
    rough(tb, .009, .004, 14, 4)
    k.add('tub', [tb], 260)
    k.add('tubiron', [hoop(.222, z, .035, .010, loc=(.46, -.12, 0), seg=28, wob=.004, seed=i, mat=m.iron) for i, z in enumerate((.09, .26))] + [S.lathe('water', [(.205, .27), (.001, .27)], 20, smooth_profile=False, loc=(.46, -.12, 0), mat=m.void)], 260, sharp=40)
    r = S.rng(4)
    ash = S.lathe('ash', [(.36, -.02), (.30, .04), (.16, .085), (.001, .10)], 30, .03, 6, mat=m.coal)
    K.remesh(ash, .014)
    K.displace(ash, .03, 8, 3, 5, vector=True)
    S.place(ash, (-.55, .24, 0), (0, 0, 0), (1.0, .8, 1))
    k.add('ash', ash, 170, texel=.8, sharp=None)
    em = []
    for i in range(9):
        a, d = r.uniform(0, 6.28), .18 * math.sqrt(r.random())
        o = S.ball('e', (0, 0, 0), (.036, .028, .022), seg=9, mat=m.ember if i % 2 else m.coal)
        K.displace(o, .012, 20, 2, i, vector=True)
        em.append(S.place(o, (-.55 + math.cos(a) * d, .22 + math.sin(a) * d * .8, .088 - d * .18), (0, 0, r.uniform(0, 360))))
    k.add('embers', em, 150, texel=.8, sharp=None)
    k.add('scrap', [bar([(.10, -.42, .02), (.34, -.46, .025)], .014, 1, square=True), S.nail('s', (.02, -.40, .02), (-1, -.1, 0), .2, .026, seed=3, mat=m.iron), S.nail('s2', (.62, .22, .02), (-.6, .7, 0), .2, .026, seed=5, mat=m.iron)], 90, sharp=None)


@piece('stash_reliquary', 'craft', 9)
def stash_reliquary(k):
    """House of the dead saint: bronze-roofed, two nailed doors, sealed with wax and chain."""
    base = [block((x, 0, -.02), (.72, .80, .19), (0, 0, 0), 600 + i, vx=.013, chips=18, mat=m.stone_dk) for i, x in enumerate((-.35, .35))]
    k.add('base', base, 260, voxel=.026)
    body = S.box('b', (0, .03, .62), (1.16, .58, .94), mat=m.wooddz)
    K.boolean(body, [S.box('d', (s * .235, -.26, .64), (.40, .08, .72)) for s in (-1, 1)])
    K.remesh(body, .011)
    K.displace(body, .004, 26, 3, 3, 'ridged', stretch=(1, 1, .06))
    K.chip(body, 26, (.015, .04), .4, 4)
    k.add('body', body, 320)
    dr = []
    for s in (-1, 1):
        for i in range(3):
            x = s * .235 + (i - 1) * .128
            dr.append(board((x, -.245, .29), (x, -.245, .99), .122, .026, (0, -1, 0), 20 + i + s * 5, vx=.009))
    k.add('doors', dr, 260)
    st = []
    for s in (-1, 1):
        for z in (.42, .86):
            st.append(S.plate('st', [(-.19, -.022), (.12, -.028), (.17, 0), (.12, .028), (-.19, .022)], .012, .006, wobble=.002, seed=int(z * 10) + s, rot=(0, 0 if s < 0 else 180, 0), loc=(s * .235, -.268, z), mat=m.iron))
    st += [S.nail('n', (s * .235 + dx, -.285, z), (0, 1, 0), .03, .014, seed=i, mat=m.iron) for i, (s, dx, z) in enumerate([(s, dx, z) for s in (-1, 1) for dx in (-.14, 0, .12) for z in (.42, .86)])]
    k.add('straps', st, 420, sharp=None)
    cl = [S.lathe('c', [(.062, .165), (.062, .22), (.036, .25), (.034, .60), (.045, .63), (.034, .66), (.034, .98), (.052, 1.02), (.064, 1.06), (.064, 1.10), (.001, 1.10)], 18, .002, i, loc=(x, y, 0), mat=m.bronze) for i, (x, y) in enumerate(((-.58, -.27), (0, -.285), (.58, -.27), (-.58, .32), (.58, .32)))]
    for i, o in enumerate(cl):
        rough(o, .0075, .002, 14, i, 5)
    k.add('columns', cl, 820)
    cor = S.box('co', (0, .02, 1.125), (1.36, .77, .07), mat=m.bronze)
    k.add('cornice', rough(cor, .010, .004, 8, 3, 12), 130)
    # roof of bell-metal scales
    rf = []
    core = _slab([(x, y, z) for x in (-.62, .62) for y, z in ((-.33, 1.15), (.37, 1.15), (.02, 1.54))], 3)
    set_mat(core, m.wooddx)
    rf.append(core)
    r = S.rng(3)
    for s in (-1, 1):
        for row in range(4):
            f = row / 4
            for i in range(9 - (row % 2)):
                x = -.56 + (i + .5 * (row % 2)) * .14
                if (s, row, i) in ((-1, 1, 6), (-1, 0, 2)):
                    continue
                y = .02 + s * (.35 * (1 - f) + .03)
                z = 1.165 + f * .385
                o = S.plate('sc', [(-.068, .13), (.068, .13), (.068, .03), (.045, -.02), (0, -.035), (-.045, -.02), (-.068, .03)], .012, .010, wobble=.004, seed=row * 9 + i, mat=m.bronze)
                S.place(o, (0, 0, 0), (-41 + r.normal(0, 2), r.normal(0, 3), 0))
                if s > 0:
                    S.place(o, (0, 0, 0), (0, 0, 180))
                rf.append(S.place(o, (x, y, z)))
    k.add('roof', rf, 1150, texel=1.15, cage=.02)
    rd = [bar([(-.66, .02, 1.56), (0, .02, 1.55), (.66, .02, 1.565)], .026, 4, mat=m.bronze, sub=14)]
    rd += [S.nail('n', (x, .02, 1.70 if i % 2 == 0 else 1.665), (0, 0, -1), .16, .030, seed=i, mat=m.iron) for i, x in enumerate((-.60, -.30, 0, .30, .60))]
    k.add('ridge', rd, 260, sharp=None)
    for s in (-1, 1):                                                    # gable boards
        g = _slab([(s * .63 + t, y, z) for t in (-.015, .015) for y, z in ((-.36, 1.15), (.40, 1.15), (.02, 1.575))], 3)
        set_mat(g, m.bronze)
        k.add(f'gable{s}', rough(g, .009, .003, 12, 3 + s, 6), 90)
    ch = [(-.62, -.30, .92), (-.40, -.34, .70), (0, -.36, .60), (.40, -.34, .72), (.62, -.30, .95)]
    k.add('chain', S.chain('ch', ch, .062, .011, ring=8, seg=5, mat=m.iron), 520, texel=.6, sharp=None)
    c = Candles(k)
    seal = S.lathe('seal', [(.075, 0), (.07, .02), (.05, .026), (.045, .016), (.001, .018)], 26, .012, 4, loc=(0, -.375, .60), rot=(90, 0, 0))
    c.wax += [seal, S.wax_drips('sd', [(-.03, -.375, .55), (.02, -.378, .54), (.05, -.375, .56)], (.06, .18), (.009, .014), 4)]
    for i, (x, y, h) in enumerate(((-.60, -.37, .07), (-.50, -.38, .045), (.62, -.37, .055))):
        c.add((x, y, .165), .026, h, i + 40, lit=False, long=(.04, .14))
    c.pool((-.55, -.36, .165), .08, 4, h=.014)
    c.finish(tris=360, vx=.0065)
