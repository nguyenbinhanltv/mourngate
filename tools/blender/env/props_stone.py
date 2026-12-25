"""Props kit: carved and broken stone."""
from props_lib import *  # noqa: F401, F403


def ring(c, rx, ry, n=16, turn=0):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False) - np.pi / 2 + turn
    return np.stack([c[0] + np.cos(a) * rx, c[1] + np.sin(a) * ry, np.full(n, float(c[2]))], 1)


def plinth(k, seed):
    """2.2 wide, 0.85 high: a cut-corner step, a lobed drum and a worn top."""
    H = .85
    base = [block((x, y, -.03), (.74, .74, .27), (0, 0, 0), seed + i, vx=.019, chips=16, mat=m.stone_dk) for i, (x, y) in enumerate([(a, b) for a in (-.73, 0, .73) for b in (-.73, 0, .73) if (a, b) != (0, 0)])]
    for o, (sx, sy) in zip([base[0], base[2], base[5], base[7]], ((-1, -1), (-1, 1), (1, -1), (1, 1))):
        K.cut(o, (sx * .87, sy * .87, 0), (sx * .7, sy * .7, 0))
    k.add('step', base, 620, voxel=.03)
    lobes = [S.lathe('l', [(.60, .2), (.60, .27), (.55, .30), (.54, .62), (.58, .66), (.62, .70), (.62, .79), (.57, H), (.001, H)], 36, loc=(x * .36, y * .36, 0), mat=m.stone) for x in (-1, 1) for y in (-1, 1)]
    drum = fused(lobes + [S.box('c', (0, 0, .52), (1.1, 1.1, H - .2 - .02), mat=m.stone)], .017, seed, .8, .7, 70, 'drum')
    k.add('drum', drum, 1000)


def ringer_body(broken):
    """Hooded mourner in heavy folds; the right arm lifts a bell."""
    z = .84
    c = lambda x, y, h: np.array([x, y, z + h])
    robe = S.cloth('robe', [ring(c(0, .06, 2.02), .34, .23), ring(c(0, .04, 1.62), .33, .25), ring(c(.01, .02, 1.12), .36, .31), ring(c(.02, .02, .55), .46, .42), ring(c(.02, .0, .02), .63, .60)],
                   closed=True, res=(200, 90), folds=10, fold_amp=.062, fold_top=.12, torn=.02, rips=0, thick=.05, seed=21, mat=m.stone_lt)
    core = S.tube('core', [c(0, .05, 2.0), c(0, .03, 1.3), c(.02, .01, .6), c(.02, 0, .06)], [.27, .29, .40, .53], seg=20, sub=20)
    bow = [robe, core]
    # shoulders and mantle
    bow.append(S.tube('sh', [c(-.40, .05, 1.96), c(0, .10, 2.07), c(.40, .05, 1.94)], [(.17, .19), (.22, .24), (.17, .19)], seg=18, sub=20))
    mantle = S.cloth('mantle', [ring(c(0, .03, 2.20), .24, .24), ring(c(0, .04, 2.02), .50, .33), ring(c(0, .05, 1.78), .60, .41), ring(c(0, .06, 1.50), .60, .44)], closed=True, res=(170, 50), folds=9, fold_amp=.036, torn=.16, rips=4, thick=.045, seed=5)
    bow.append(mantle)
    if not broken:
        h = c(0, -.09, 2.40)
        hood = [S.ball('h', h + (0, .03, .02), (.235, .27, .275), (-18, 0, 0)), S.tube('peak', [h + (0, .02, .16), h + (0, .17, .22), h + (.02, .32, .10)], [.18, .12, .045]),
                S.tube('cowl', [h + (0, -.01, -.10), c(0, .05, 2.05)], [.235, .33]), S.tube('brow', [h + (-.19, -.13, -.18), h + (-.16, -.24, .06), h + (0, -.29, .17), h + (.16, -.24, .06), h + (.19, -.13, -.18)], [.05, .055, .06, .055, .05])]
        bow += hood
    else:
        bow.append(S.tube('neck', [c(0, .04, 1.95), c(0, -.02, 2.28)], [.24, .17], seg=16))
    # left arm: hangs forward and holds the rope that falls to the plinth
    hl = c(.40, -.50, 1.18)
    bow.append(S.tube('al', [c(.40, .03, 1.95), c(.55, -.10, 1.60), c(.50, -.36, 1.36), hl + (0, .05, .04)], [.15, .165, .15, .13], seg=16, sub=26))
    slv = S.cloth('sl', [ring(c(.51, -.30, 1.38), .13, .13), ring(c(.49, -.36, 1.12), .15, .13), ring(c(.47, -.34, .84), .11, .09)], closed=True, res=(60, 30), folds=5, fold_amp=.03, torn=.2, rips=1, thick=.05, seed=9)
    bow.append(slv)
    bow.append(S.ball('fl', hl, (.085, .10, .085)))
    # right arm: up, sleeve slipped back
    sh, el = c(-.40, .04, 1.96), c(-.62, -.16, 2.22)
    hr = c(-.56, -.30, 2.66)
    if broken:
        hr = c(-.60, -.22, 2.36)
        bow.append(S.tube('ar', [sh, el, hr], [.16, .165, .10], seg=16, sub=20))
    else:
        bow.append(S.tube('ar', [sh, el, el + (.0, -.03, .10), hr], [.16, .175, .13, .072], seg=16, sub=26))
        bow.append(S.ball('fr', hr + (0, 0, .03), (.075, .085, .08)))
    slv = S.cloth('sr', [ring(el + (.02, .02, .10), .15, .15), ring(el + (.0, .02, -.18), .20, .17), ring(el + (.02, .06, -.52), .13, .10)], closed=True, res=(60, 30), folds=5, fold_amp=.032, torn=.22, rips=1, thick=.05, seed=14)
    bow.append(slv)
    o = K.fuse(bow, .0155, 'figure', 1, m.stone_lt)
    if not broken:
        K.boolean(o, [S.ball('face', c(0, -.36, 2.33), (.145, .24, .20), (16, 0, 0)), S.ball('face2', c(0, -.20, 2.30), (.15, .17, .19))])
        K.remesh(o, .0155)
    else:
        neck = c(0, .0, 2.17)
        K.cut(o, neck, (.25, -.35, 1))
        K.remesh(o, .0155)
        K.cut(o, hr, (-.3, .2, 1))
        K.remesh(o, .0155)
    K.displace(o, .02, 2.2, 3, 31, vector=True)
    K.displace(o, .010, 7, 3, 32, 'ridged', stretch=(1, 1, .22))
    K.chip(o, 70, (.025, .075), .4, 33)
    K.displace(o, .006, 16, 1, 34, 'pits')
    return o, hr, hl


@piece('statue_ringer', 'stone', 14)
def statue_ringer(k):
    plinth(k, 11)
    o, hr, hl = ringer_body(False)
    k.add('figure', o, 3600, texel=1.15, sharp=None)
    # the bell in the raised hand: real bronze that has bled verdigris
    top = hr + (0, -.02, .15)
    grip = S.tube('grip', [top, hr + (0, 0, -.13)], [.035, .032], mat=m.woodz)
    bl = S.lathe('bell', [(.03, .0), (.085, -.012), (.115, -.06), (.125, -.17), (.15, -.26), (.215, -.35), (.225, -.375), (.20, -.37)], 40, .006, 3, loc=hr + (0, 0, -.12), mat=m.bronze)
    clap = S.tube('clap', [hr + (0, 0, -.3), hr + (.03, -.02, -.55)], [.02, .045], mat=m.iron)
    rough(bl, .01, .003, 9, 4, 6)
    k.add('bell', [grip, bl, clap], 460, texel=1.2)
    # rope down to the plinth and once around the feet
    z = .86
    rp = [hl + (.0, -.02, .10), hl + (-.01, -.05, -.05), hl + (.02, -.10, -.40), (.44, -.66, z + .30), (.40, -.72, z + .05), (.18, -.78, z + .04), (-.10, -.74, z + .045), (-.30, -.80, z + .03), (-.42, -.92, z - .04), (-.47, -1.0, z - .28), (-.44, -1.05, z - .5)]
    k.add('rope', S.rope('rope', rp, .036, pitch=3.2, mat=m.rope), 620, texel=.8, sharp=None)
    # votive candles at the feet, nails in the hood
    c = Candles(k)
    for i, (x, y, r, h) in enumerate(((.62, -.62, .045, .16), (.74, -.50, .036, .10), (.52, -.76, .033, .07), (-.62, -.60, .04, .12), (-.74, -.48, .033, .06))):
        c.add((x, y, .845), r, h, i, lit=False, long=(.1, .42) if i in (0, 2, 3) else None)
    c.pool((.63, -.62, .845), .2, 2, h=.025)
    c.pool((-.67, -.54, .845), .15, 4, h=.025)
    c.finish(tris=520, vx=.009, mat=m.wax_dk)
    n = [S.nail('n', p + d * .10, -np.array(d), .28, .034, seed=i, mat=m.iron) for i, (p, d) in enumerate(((np.array([-.10, .05, 3.52]), unit([-.35, .1, 1])), (np.array([.07, .10, 3.50]), unit([.3, .4, 1])), (np.array([.17, -.05, 3.42]), unit([.8, -.2, .8])),
                                                                                                          (np.array([-.30, .22, 2.95]), unit([-.5, .8, .5])), (np.array([.28, .28, 2.90]), unit([.4, .9, .5]))))]
    k.add('nails', n, 300, sharp=None)


@piece('statue_headless', 'stone', 12)
def statue_headless(k):
    plinth(k, 41)
    o, hr, hl = ringer_body(True)
    k.add('figure', o, 3200, texel=1.15, sharp=None)
    # the head lies at the feet, the bell has rolled off and split
    hd = K.fuse([S.ball('h', (0, 0, 0), (.225, .26, .265)), S.tube('pk', [(0, .02, .14), (0, .17, .18), (.02, .30, .05)], [.17, .11, .04]), S.tube('nk', [(0, .02, -.12), (0, .03, -.24)], [.2, .19]),
                 S.tube('brow', [(-.19, -.14, -.18), (-.16, -.24, .05), (0, -.29, .15), (.16, -.24, .05), (.19, -.14, -.18)], [.045] * 5)], .012, 'head', 1, m.stone_lt)
    K.boolean(hd, [S.ball('f', (0, -.30, -.02), (.14, .24, .19))])
    K.cut(hd, (0, 0, -.2), (.2, -.1, -1))
    K.erode(hd, .7, .5, 5, 26)
    S.place(hd, (-.45, -.77, 1.02), (62, 18, -52))
    k.add('head', hd, 560)
    b = S.lathe('bell', [(.03, .0), (.085, -.012), (.115, -.06), (.125, -.17), (.15, -.26), (.215, -.35), (.23, -.385)], 40, .006, 3, thick=.022, mat=m.bronze)
    K.remesh(b, .009)
    K.boolean(b, [S.extrude('cr', [(-.05, -.02), (.05, -.02), (.0, .3)], [(.16, 0, -.45), (.17, .02, -.3), (.15, 0, -.18)], scale=[.8, .5, .1])])
    S.place(b, (.56, -.74, .97), (-74, 12, 58))
    k.add('bell', b, 420, cage=.02)
    rp = [hl + (.0, -.02, .10), hl + (0, -.06, -.06), hl + (.03, -.08, -.22)]
    k.add('rope', S.rope('rope', rp, .036, pitch=3.2, mat=m.rope), 150, texel=.8, sharp=None)
    ch = [(-1.0, -.40, .30), (-.99, -.78, .24), (-.62, -1.03, .30), (-.1, -1.0, .52), (.36, -1.02, .44), (.80, -.88, .28), (1.02, -.44, .34)]
    k.add('chain', S.chain('chain', ch, .10, .017, ring=10, mat=m.iron), 700, texel=.7, sharp=None)
    k.add('nails', [S.nail('n', p, d, .22, .036, seed=i, mat=m.iron) for i, (p, d) in enumerate((((-1.03, -.38, .33), (1, .2, 0)), ((1.04, -.42, .37), (-1, .2, 0)), ((-.1, -1.05, .56), (0, 1, 0)), ((.02, -.03, 3.1), (.1, .1, -1)), ((-.12, .05, 3.08), (0, 0, -1))))], 260, sharp=None)
    c = Candles(k)
    c.pool((.05, -.60, .845), .17, 7, h=.028)
    for i, (x, y, r, h) in enumerate(((.02, -.62, .045, .05), (.12, -.55, .036, .09), (-.06, -.54, .03, .03))):
        c.add((x, y, .845), r, h, i + 9, lit=False, long=(.08, .3) if i == 0 else None)
    c.finish(tris=260, vx=.009, mat=m.wax_dk)


def arcade(ob_w, ob_d, z0, z1, n_long, n_end, depth=.05):
    """Cutters for pointed blind arches on the four sides of a box."""
    out = []

    def arch(w, h):
        a = [(-w / 2, 0), (w / 2, 0), (w / 2, h * .55)]
        for t in np.linspace(.15, 1, 5):
            a.append((w / 2 * (1 - t ** 1.6), h * (.55 + .45 * math.sin(t * math.pi / 2))))
        return a + [(-x, y) for x, y in a[::-1][1:-2]] + [(-w / 2, h * .55)]
    h = z1 - z0
    for s in (-1, 1):
        for i in range(n_long):
            w = ob_w / n_long
            x = -ob_w / 2 + w * (i + .5)
            o = np.array(arch(w * .74, h))
            pts = [(x + a, y, z0 + b) for y in (s * (ob_d / 2 - depth), s * (ob_d / 2 + .1)) for a, b in o]
            out.append(_prism(pts, len(o)))
        for i in range(n_end):
            w = ob_d / n_end
            y = -ob_d / 2 + w * (i + .5)
            o = np.array(arch(w * .74, h))
            pts = [(x, y + a, z0 + b) for x in (s * (ob_w / 2 - depth), s * (ob_w / 2 + .1)) for a, b in o]
            out.append(_prism(pts, len(o)))
    return out


def _prism(pts, n):
    f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)]
    return S._fix(mg.util.new_obj('prism', pts, f))


def effigy():
    """The dead bell-ringer lying on the lid, head towards -X, along X. Top about 0.24 above z = 0."""
    q = [S.tube('body', [(-.50, 0, .05), (-.25, 0, .07), (.15, 0, .07), (.55, 0, .055), (.78, 0, .06)], [(.21, .11), (.23, .12), (.18, .10), (.17, .085), (.13, .08)], seg=20, sub=30, up=(0, 0, 1)),
         S.ball('hood', (-.70, 0, .10), (.175, .15, .125)), S.tube('cowl', [(-.64, 0, .08), (-.46, 0, .07)], [(.15, .11), (.22, .10)], up=(0, 0, 1)),
         S.tube('armL', [(-.45, .22, .08), (-.22, .26, .11), (-.10, .08, .20)], [.075, .07, .055]), S.tube('armR', [(-.45, -.22, .08), (-.22, -.26, .11), (-.10, -.08, .20)], [.075, .07, .055]),
         S.lathe('bell', [(.001, .13), (.03, .125), (.05, .10), (.055, .05), (.085, .0), (.095, -.02), (.001, -.02)], 24, loc=(-.04, 0, .17), rot=(0, 84, 0)),
         S.box('pillow', (-.72, 0, .02), (.42, .50, .10)), S.ball('ft', (.84, .06, .09), (.05, .055, .10)), S.ball('ft2', (.84, -.07, .085), (.05, .055, .095))]
    o = K.fuse(q, .010, 'effigy', 2)
    K.boolean(o, [S.ball('fc', (-.70, 0, .205), (.108, .088, .080))])
    face = K.fuse([S.ball('fa', (-.695, 0, .135), (.092, .066, .052)), S.tube('no', [(-.725, 0, .180), (-.685, 0, .204), (-.672, 0, .190)], [.012, .016, .017], seg=8), S.ball('br', (-.742, 0, .170), (.020, .056, .018)), S.ball('ch', (-.622, 0, .168), (.022, .026, .016))], .0065, 'face', 1)
    K.boolean(face, [S.ball('e', (-.716, y, .196), (.017, .023, .020)) for y in (-.032, .032)] + [S.ball('mo', (-.647, 0, .198), (.009, .028, .016))])
    o = K.fuse([o, face], .0085, 'effigy', 0)
    K.displace(o, .008, 9, 3, 6, 'ridged', stretch=(.18, 1, 1), mask=lambda p, n: (p[:, 0] > -.45) * 1.0)
    return o


@piece('sarcophagus', 'stone', 9)
def sarcophagus(k):
    body = S.box('b', (0, 0, .46), (2.06, .80, .66), mat=m.stone)
    K.boolean(body, arcade(2.0, .80, .24, .68, 5, 2))
    foot = S.box('f', (0, 0, .085), (2.28, .99, .17), mat=m.stone)
    mould = S.box('mo', (0, 0, .185), (2.16, .90, .05))
    body = fused([body, foot, mould, S.box('mt', (0, 0, .775), (2.14, .88, .05))], .0125, 4, .75, .6, 70, 'body')
    k.add('body', body, 1300)
    lid = K.fuse([S.box('l1', (0, 0, .845), (2.27, .985, .10)), S.box('l2', (0, 0, .915), (2.12, .86, .07), taper=.94)], .0125, 'lid', 1, m.stone)
    K.erode(lid, .8, .6, 9, 60)
    ef = S.place(effigy(), (0, 0, .925))
    lid = K.fuse([lid, ef], .0115, 'lid', 0, m.stone_lt)
    K.chip(lid, 40, (.015, .05), .4, 3)
    K.displace(lid, .004, 18, 1, 8, 'pits')
    k.add('lid', lid, 1500, texel=1.25, sharp=55)
    n = [S.nail('n', (x, y, .955 + .03), (0, 0, -1), .16, .034, bend=.3, seed=i, mat=m.iron) for i, (x, y) in enumerate(((-1.04, -.42), (-.35, -.455), (.35, -.45), (1.03, -.43), (1.04, .42), (.33, .455), (-.36, .45), (-1.04, .43)))]
    k.add('nails', n, 380, sharp=None)
    ch = S.chain('chain', [(.46, -.53, .08), (.45, -.55, .55), (.45, -.54, .88), (.44, -.36, 1.0), (.43, 0, 1.12), (.44, .36, 1.0), (.45, .54, .88), (.45, .55, .5), (.45, .53, .08)], .085, .015, ring=10, mat=m.iron)
    k.add('chain', ch, 620, texel=.7, sharp=None)
    c = Candles(k)
    for i, (x, y, r, h) in enumerate(((-.98, -.28, .04, .11), (-1.03, -.17, .032, .06), (-.90, -.35, .03, .04))):
        c.add((x, y, .955), r, h, i + 3, lit=False, long=(.12, .5) if i < 2 else None)
    c.pool((-.98, -.27, .955), .13, 7, h=.022)
    c.wax.append(S.wax_drips('run', [(-.95, -.495, .90), (-.88, -.497, .89), (-1.02, -.50, .90)], (.2, .55), (.013, .02), 5))
    c.finish(tris=320, vx=.008, mat=m.wax_dk)


@piece('sarcophagus_open', 'stone', 9, keep=(False, False))
def sarcophagus_open(k):
    y0 = .34
    body = S.box('b', (0, y0, .485), (2.06, .84, .77), mat=m.stone)
    K.boolean(body, arcade_at(y0))
    K.boolean(body, S.box('hole', (0, y0, .65), (1.82, .60, .80)))
    body = K.fuse([body, S.box('f', (0, y0, .085), (2.26, 1.0, .17))], .0135, 'body', 1, m.stone)
    K.boolean(body, [S.ball('bite', (.92, y0 - .46, .93), (.30, .22, .24), (0, 20, 30)), S.ball('bite2', (-.5, y0 + .5, .95), (.2, .2, .12))])
    K.remesh(body, .0135)
    K.erode(body, .9, .6, 14, 80)
    k.add('body', body, 1700)
    # what is left inside: shroud, skull, ribs
    sh = S.cloth('shroud', [[(-.8, y0 + .25, .56), (0, y0 + .26, .60), (.8, y0 + .24, .52)], [(-.8, y0, .46), (0, y0 + .02, .50), (.8, y0, .42)], [(-.85, y0 - .27, .52), (-.1, y0 - .27, .58), (.6, y0 - .27, .55)], [(-.82, y0 - .46, .84), (-.35, y0 - .455, .86), (.05, y0 - .46, .86)], [(-.7, y0 - .50, .50), (-.35, y0 - .51, .42), (-.1, y0 - .50, .52)]],
                 res=(90, 50), folds=8, fold_amp=.018, torn=.2, rips=3, thick=.02, seed=4, mat=m.linen_dk)
    K.remesh(sh, .011)
    K.displace(sh, .012, 6, 3, 5, vector=True)
    k.add('shroud', sh, 520, sharp=None)
    bones = [S.skull('sk', (-.62, y0 - .02, .62), .23, yaw=70, pitch=-20, jaw=True, seed=3, mat=m.bone)]
    for i in range(6):
        x = -.36 + i * .075
        bones.append(S.tube('rib', [(x, y0 - .15, .56), (x + .02, y0 - .13, .68), (x + .01, y0, .72), (x + .02, y0 + .12, .67), (x, y0 + .15, .55)], .014, seg=6, sub=14, mat=m.bone))
    bones.append(S.tube('fem', [(.22, y0 - .05, .56), (.62, y0 + .04, .54)], [.03, .026], mat=m.bone))
    bones.append(S.tube('arm', [(-.30, y0 - .22, .70), (-.33, y0 - .33, 1.05), (-.28, y0 - .50, .97)], [.022, .018, .016], mat=m.bone))
    bones.append(S.hand('hd', (-.28, y0 - .49, .98), (.1, -.3, -1), (0, 1, 0), .20, 25, 12, 1, .6, 4, m.bone))
    k.add('bones', bones, 900, sharp=None)
    # the lid was broken from the inside: one half leans on the rim, the other lies in the snow
    lid = K.fuse([S.box('l1', (0, 0, .05), (2.26, .98, .10)), S.box('l2', (0, 0, .12), (2.12, .86, .06), taper=.94), S.place(effigy(), (0, 0, .12))], .0135, 'lid', 1, m.stone_lt)
    a = dup(lid, 'lidA')
    K.cut(a, (.12, 0, 0), (1, .35, .1))
    K.cut(lid, (.22, 0, 0), (-1, -.35, -.1))
    for o, s in ((a, 2), (lid, 3)):
        K.erode(o, .8, .6, s, 50)
        K.displace(o, .03, 5, 3, s, mask=lambda p, n: (np.abs(n[:, 0]) > .7) * 1.0)
    S.place(a, (0, 0, 0), (0, 0, 0))
    S.place(a, (-.08, -.36, .47), (52, 0, 5))
    S.place(lid, (-.68, 0, 0))
    S.place(lid, (.82, -.42, .40), (63, 24, -9))
    k.add('lidA', a, 1100, sharp=55)
    k.add('lidB', lid, 1000, sharp=55)
    n = [S.nail('n', p, d, .2, .036, bend=.7, seed=i, mat=m.iron) for i, (p, d) in enumerate((((-1.05, -.45, .05), (.6, -.4, -.1)), ((-.80, -.72, .04), (-.5, .7, -.05)), ((-1.02, y0 - .43, .87), (0, .1, -1)), ((1.02, y0 + .43, .87), (0, .1, -1)), ((-1.18, -.10, .04), (.2, 1, 0)), ((.35, y0 + .455, .87), (.1, 0, -1))))]
    k.add('nails', n, 300, sharp=None)
    k.add('chain', S.chain('chain', [(-1.1, .1, .20), (-1.22, -.12, .05), (-1.0, -.34, .035), (-1.30, -.52, .035), (-1.48, -.36, .035)], .085, .015, ring=10, mat=m.iron), 420, texel=.7, sharp=None)


def arcade_at(y0):
    c = arcade(2.0, .84, .26, .70, 5, 2)
    return [S.place(o, (0, y0, 0)) for o in c]


@piece('altar', 'stone', 9)
def altar(k):
    slabs = [S.box('p', (0, 0, .07), (2.36, 1.04, .14)), S.box('b', (0, .02, .42), (2.02, .74, .60))]
    K.boolean(slabs[1], arcade(1.96, .74, .20, .64, 5, 2, .09))
    S.place(slabs[1], (0, .0, 0))
    piers = [S.lathe('q', [(.10, .14), (.10, .20), (.07, .23), (.065, .60), (.09, .66), (.11, .72), (.11, .78)], 20, loc=(x, y, 0)) for x in (-1.0, 1.0) for y in (-.40, .40)]
    b = fused(slabs + piers + [S.box('t', (0, 0, .745), (2.30, .98, .07))], .0135, 8, .7, .6, 60, 'base', m.stone)
    k.add('base', b, 1000)
    top = block((0, 0, .775), (2.58, 1.18, .165), (0, 0, 0), 31, vx=.014, chips=40, wear=.8, mat=m.stone_lt)
    K.boolean(top, S.ball('bite', (1.30, -.62, .95), (.24, .16, .12), (0, 0, 30)))
    K.remesh(top, .014)
    K.chip(top, 12, (.03, .07), .4, 3)
    k.add('top', top, 460, texel=1.15)
    z = .948
    # torn oxblood frontal with a pale nailed bell
    xs = np.linspace(-.52, .56, 7)
    row = lambda y, zz, d=0: [(x + d * x, y + .008 * math.sin(i * 2.1), zz) for i, x in enumerate(xs)]
    cl = S.cloth('cloth', [row(.60, .58), row(.605, .90), row(.55, z + .012), row(0, z + .012), row(-.55, z + .012), row(-.615, .90), row(-.625, .66, .02), row(-.63, .30, .04)], res=(100, 120), folds=6, fold_amp=.016, fold_top=.12, torn=.10, rips=5, holes=3, thick=.014, seed=6, mat=m.ox)
    k.add('cloth', cl, 760, sharp=None, cage=.02)
    em = [S.plate('em', o, .010, .006, wobble=.002, seed=i, mat=m.thread) for i, o in enumerate((
        [(-.05, .19), (.05, .19), (.075, .10), (.085, -.02), (.15, -.12), (-.15, -.12), (-.085, -.02), (-.075, .10)], [(-.022, .30), (.022, .30), (.006, -.32), (-.006, -.32)], [(-.52, -.215), (.56, -.205), (.56, -.235), (-.52, -.245)]))]
    for i, o in enumerate(em):
        S.place(o, (.02 if i < 2 else 0, -.643 - .004 * (i == 1), .62 if i < 2 else .62))
    k.add('emblem', em, 220, sharp=None, cage=.012)
    c = Candles(k)
    r = S.rng(4)
    for s, pts in ((-1, ((-1.10, -.30, .20), (-.98, -.42, .13), (-.90, -.22, .17), (-1.12, -.08, .09), (-.80, -.40, .07))), (1, ((1.02, -.30, .16), (.88, -.42, .10), (.84, -.18, .205), (1.10, -.12, .12), (.96, .02, .07)))):
        for i, (x, y, h) in enumerate(pts):
            c.add((x, y, z - .004), .034 + .012 * r.random(), h, i + 20 + s, drips=6)
        c.pool((s * .97, -.27, z - .006), .24, 5 + s, (1.0, 1.1), h=.022, lobes=9)
        c.wax.append(S.wax_drips('run', [(s * x, -.60, z - .01) for x in ((.80, .87, .96, 1.03, 1.10) if s < 0 else (.78, .86, .93))], (.10, .50), (.014, .026), 7 + s))
    c.finish(tris=1100, vx=.0085, texel=1.2)
    bell = S.lathe('bell', [(.015, .16), (.05, .155), (.066, .13), (.07, .07), (.105, .015), (.112, 0), (.10, .0), (.001, .02)], 32, .003, 3, loc=(.05, -.12, z + .015), rot=(0, 0, 0), mat=m.bronze_s)
    k.add('bell', [bell, S.tube('h', [(.05, -.12, z + .16), (.05, -.12, z + .21)], [.016, .02], mat=m.woodz)], 220, texel=1.3)
    k.add('skull', S.skull('sk', (-.36, -.05, z + .085), .19, yaw=28, pitch=4, jaw=False, seed=5, mat=m.bone), 300, texel=1.2, sharp=None)


@piece('dais', 'stone', 12)
def dais(k):
    r = S.rng(3)
    blocks = []
    for i in range(3):
        w, y1, y0, z = 5 - i * .62, 1.7, -1.7 + i * .33, i * .15
        n = 8 - i
        for j in range(n):                                               # front riser stones
            x = -w / 2 + w * (j + .5) / n
            if i == 2 and j == 0:
                continue
            blocks.append(block((x + r.normal(0, .004), y0 + .30, z - (.03 if i == 0 else .01)), (w / n - .012, .60, .16 + (.03 if i == 0 else .01) + r.normal(0, .004)), (r.normal(0, .5), r.normal(0, .5), r.normal(0, .3)), 100 * i + j, vx=.018, chips=16, mat=m.stone if (i + j) % 3 else m.stone_dk))
        for s in (-1, 1):
            for j in range(4 - (i == 2)):
                y = y0 + .6 + (y1 - y0 - .6) * (j + .5) / (4 - (i == 2))
                blocks.append(block((s * (w / 2 - .30), y, z - (.03 if i == 0 else .01)), (.60, (y1 - y0 - .6) / (4 - (i == 2)) - .012, .16 + (.03 if i == 0 else .01) + r.normal(0, .004)), (r.normal(0, .5), r.normal(0, .5), 0), 100 * i + 40 + j + s, vx=.018, chips=14, mat=m.stone if (j + s) % 2 else m.stone_dk))
    k.add('steps', blocks, 1500, voxel=.035)
    # paving of the platform, one slab sunk and cracked
    pav = []
    w, y0, y1 = 3.76 - 1.2, -1.04 + .6, 1.7
    for a in range(3):
        for b in range(3):
            x, y = -w / 2 + w * (a + .5) / 3, y0 + (y1 - y0) * (b + .5) / 3
            sz = (w / 3 - .014, (y1 - y0) / 3 - .014, .13)
            if (a, b) == (1, 0):
                o = block((x, y, .31), sz, (1.2, -1.5, 0), 7, vx=.016, chips=22, mat=m.stone_lt)
                o2 = dup(o)
                K.cut(o, (x + .06, y, .4), (1, .5, 0))
                K.cut(o2, (x + .075, y, .4), (-1, -.5, 0))
                pav += [S.place(o, (0, 0, -.012), (0, 0, 0)), o2]
            else:
                pav.append(block((x, y, .315 + r.normal(0, .003)), sz, (r.normal(0, .4), r.normal(0, .4), r.normal(0, .4)), 60 + a * 5 + b, vx=.016, chips=16, mat=m.stone_lt if (a + b) % 2 else m.stone))
    k.add('paving', pav, 700, voxel=.03)
    rub = [block((x, y, .29), (a, b, c), (r.uniform(-20, 20), r.uniform(-20, 20), r.uniform(0, 90)), 300 + i, vx=.012, chips=10, mat=m.stone_dk) for i, (x, y, a, b, c) in enumerate(((-1.66, -.86, .30, .22, .14), (-1.42, -.98, .2, .16, .11), (-1.72, -1.2, .16, .12, .09), (-1.55, -.62, .24, .3, .12)))]
    k.add('rubble', rub, 260)
    c = Candles(k)
    c.pool((1.50, -.80, .452), .26, 4, (1, .8), h=.014, lobes=9)
    c.pool((1.22, -.92, .452), .12, 8, h=.012)
    c.wax.append(S.wax_drips('w', [(1.36 + .07 * i, -1.045, .45) for i in range(5)], (.06, .14), (.016, .03), 3))
    c.finish(tris=200, vx=.012, mat=m.wax_dk, texel=.8)


def broken_blocks(k, spec, seed, vx, tris, name='blocks', wear=1.1):
    """spec: (x, y, z, w, d, h, rx, ry, rz, substance)."""
    out = [block(s[:3], s[3:6], s[6:9], seed + i, vx=vx, chips=22, wear=wear, mat=getattr(m, s[9] if len(s) > 9 else 'stone')) for i, s in enumerate(spec)]
    r = S.rng(seed)
    for i, o in enumerate(out):                                          # each stone lost a corner
        p = co(o)
        c = p.mean(0)
        d = unit(np.array([r.normal(), r.normal(), r.uniform(.1, 1)]))
        K.cut(o, c + d * np.percentile((p - c) @ d, 93), d)
    k.add(name, out, tris, voxel=None, sharp=42)
    return out


def scree(k, n, rx, ry, seed, size=(.05, .13), tris=26, avoid=0.0, z=0.0, mats=('stone', 'stone_dk')):
    r = S.rng(seed)
    out = []
    for i in range(n):
        a, d = r.uniform(0, 6.28), math.sqrt(r.uniform(avoid, 1))
        s = r.uniform(*size)
        o = S.ball('s', (0, 0, 0), (s * .5, s * r.uniform(.3, .5), s * r.uniform(.2, .42)), seg=14, mat=getattr(m, mats[i % len(mats)]))
        K.displace(o, s * .3, 1.3 / s, 2, seed + i, vector=True)
        K.chip(o, 5, (s * .2, s * .45), .7, seed + i)
        out.append(S.place(o, (math.cos(a) * rx * d, math.sin(a) * ry * d, s * .12 + z), (r.uniform(-30, 30), r.uniform(-30, 30), r.uniform(0, 360))))
    k.add('scree', out, n * tris, texel=.8, sharp=None)


@piece('rubble_s', 'stone', 3, stretch=.4)
def rubble_s(k):
    broken_blocks(k, [(-.12, .06, -.05, .34, .28, .25, 9, -12, 20), (.16, -.04, -.05, .28, .24, .19, -14, 10, -35, 'stone_dk'), (.02, -.20, -.04, .20, .17, .14, 6, 20, 55), (.02, .06, .14, .22, .17, .13, 24, -14, 70, 'stone_lt'), (-.27, -.12, -.03, .15, .14, .11, 5, 5, 10, 'stone_dk')], 7, .0095, 420)
    scree(k, 9, .38, .28, 3, (.05, .10), 20, .35)


def moulding(length, seed, vx=.012):
    """Broken length of a rib or cornice: a profile swept along X, lying on its back."""
    prof = [(-.17, 0), (-.17, .07), (-.12, .09), (-.13, .16), (-.07, .19), (-.05, .27), (.05, .27), (.07, .19), (.13, .16), (.12, .09), (.17, .07), (.17, 0)]
    o = S.extrude('mould', prof, [(-length / 2, 0, 0), (0, 0, 0), (length / 2, 0, 0)], sub=4, up=(0, 0, 1), mat=m.stone_lt)
    p = co(o)
    if np.ptp(p[:, 2]) < np.ptp(p[:, 1]) * .5:
        S.place(o, (0, 0, 0), (90, 0, 0))
    K.remesh(o, vx)
    K.displace(o, .03, 5, 3, seed, mask=lambda p, n: (np.abs(n[:, 0]) > .7) * 1.0)
    K.erode(o, .8, .45, seed, 40)
    return S.place(o, (0, 0, -float(co(o)[:, 2].min())))


@piece('rubble_m', 'stone', 5, stretch=.4)
def rubble_m(k):
    broken_blocks(k, [(-.40, .16, -.08, .58, .46, .42, 8, -9, 14), (.22, .22, -.08, .52, .44, .34, -10, 8, -24, 'stone_dk'), (-.05, -.30, -.08, .46, .34, .30, 12, 10, 38, 'stone_lt'), (.52, -.16, -.06, .34, .30, .24, -8, -16, 60), (-.05, .10, .26, .42, .32, .24, 20, -12, 50, 'stone_lt'),
                      (-.60, -.28, -.05, .28, .24, .19, 10, 14, 12, 'stone_dk')], 21, .0125, 900)
    o = S.place(moulding(.62, 5), (.36, -.02, .22), (18, -24, 28))
    k.add('mould', o, 260)
    scree(k, 18, .76, .56, 5, (.07, .16), 22, .4)


@piece('rubble_l', 'organic', 8, stretch=.4)
def rubble_l(k):
    broken_blocks(k, [(-.75, .30, -.12, .95, .75, .66, 7, -8, 12), (.35, .45, -.12, .90, .70, .60, -9, 7, -20, 'stone_dk'), (-.20, -.45, -.12, .80, .55, .48, 12, 9, 34), (.95, -.05, -.10, .62, .56, .44, -8, -14, 58, 'stone_lt'), (-1.10, -.35, -.10, .52, .46, .36, 9, 12, 16, 'stone_dk'),
                      (-.10, .22, .42, .78, .52, .38, 16, -10, 42, 'stone_lt'), (.55, -.62, -.08, .48, .36, .30, 8, -12, 24), (1.15, .55, -.08, .42, .38, .30, 12, 6, 70, 'stone_dk')], 51, .0165, 1700)
    k.add('mould', [S.place(moulding(1.05, 5, .014), (.62, -.05, .34), (14, -26, 30)), S.place(moulding(.7, 8, .014), (-.95, -.62, .0), (0, -4, -38))], 520)
    # a drowned face looks out of the heap
    hd = K.fuse([S.ball('h', (0, 0, 0), (.20, .235, .26)), S.tube('br', [(-.17, -.14, -.12), (-.15, -.22, .06), (0, -.26, .16), (.15, -.22, .06), (.17, -.14, -.12)], [.045] * 5)], .011, 'head', 1, m.stone_lt)
    K.boolean(hd, [S.ball('f', (0, -.27, -.02), (.13, .14, .17))])
    face = K.fuse([S.ball('fa', (0, -.10, -.02), (.115, .10, .16)), S.tube('no', [(0, -.18, .05), (0, -.225, -.03)], [.018, .028]), S.ball('ch', (0, -.17, -.13), (.05, .04, .035))], .011, 'face', 1, m.stone_lt)
    K.boolean(face, [S.ball('e1', (.045, -.205, .035), (.03, .03, .022)), S.ball('e2', (-.045, -.205, .035), (.03, .03, .022)), S.ball('mo', (0, -.215, -.085), (.035, .035, .03))])
    hd = K.fuse([hd, face], .010, 'head', 1, m.stone_lt)
    K.erode(hd, .5, .4, 5, 26)
    k.add('head', S.place(hd, (-.30, -.80, .20), (-28, 22, -24)), 520, texel=1.3)
    bar_ = bar([(.05, .1, .6), (.18, -.15, .85), (.42, -.30, .88)], [.024, .022, .018], 3, square=True)
    k.add('iron', [bar_, S.nail('n', (-.62, .02, .72), (.2, .1, -1), .3, .05, seed=2, mat=m.iron)], 120, sharp=None)
    scree(k, 34, 1.45, 1.05, 9, (.09, .22), 22, .45)


@piece('headstone_a', 'stone', 4)
def headstone_a(k):
    o = [(-.33, -.12), (.33, -.12), (.33, .60), (.35, .68), (.30, .78), (.20, .84), (.12, .95), (0, 1.0), (-.12, .95), (-.20, .84), (-.30, .78), (-.35, .68), (-.33, .60)]
    st = _prism([(x, y, z) for y in (-.075, .075) for x, z in o], len(o))
    set_mat(st, m.slate)
    inner = [(-.25, .30), (.25, .30), (.25, .60), (.16, .76), (0, .88), (-.16, .76), (-.25, .60)]
    K.boolean(st, _prism([(x, y, z) for y in (-.12, -.052) for x, z in inner], len(inner)))
    # bell in relief, hung from a nail
    b = _prism([(x, y, z) for y in (-.082, -.03) for x, z in [(-.03, .72), (.03, .72), (.055, .66), (.065, .56), (.115, .47), (-.115, .47), (-.065, .56), (-.055, .66)]], 8)
    st = K.fuse([st, b, S.ball('cl', (0, -.055, .445), (.028, .028, .03)), S.box('nl', (0, -.055, .77), (.022, .05, .10)), S.box('foot', (0, 0, .0), (.70, .18, .17))], .0085, 'stone', 1, m.slate)
    K.displace(st, .003, 30, 2, 5, mask=lambda p, n: ((p[:, 2] > .16) & (p[:, 2] < .30) & (n[:, 1] < -.7)) * 1.0)
    K.erode(st, .8, .42, 12, 60)
    S.place(st, (0, 0, 0), (0, 3.2, 0))
    K.cut(st, (.30, 0, .80), (1, .2, .9))
    k.add('stone', st, 640)
    c = Candles(k)
    c.add((-.19, -.075, .0), .026, .07, 4, lit=False)
    c.add((-.25, -.07, .0), .02, .04, 5, lit=False)
    c.finish(tris=90, vx=.006, mat=m.wax_dk)


@piece('headstone_b', 'stone', 4, stretch=.35)
def headstone_b(k):
    st = S.box('s', (0, 0, .30), (.54, .16, .86), taper=.9, mat=m.slate)
    K.boolean(st, _prism([(x, y, z) for y in (-.12, -.055) for x, z in [(-.19, .14), (.19, .14), (.17, .60), (-.17, .60)]], 4))
    nl = [S.box('v', (0, -.065, .38), (.045, .05, .42), taper=1.0), S.box('h', (0, -.066, .565), (.15, .055, .05))]        # a nail as the only epitaph
    S.taper(nl[0], 2, .35, 1.1)
    st = K.fuse([st] + nl, .0085, 'stone', 1, m.slate)
    S.place(st, (0, 0, 0), (-4, 4, 0))
    K.erode(st, 1.0, .42, 22, 70)
    a = dup(st, 'top')
    K.cut(st, (0, 0, .50), (-.35, 0, 1))
    K.cut(a, (0, 0, .515), (.35, 0, -1))
    S.place(a, (.026, -.012, .0), (0, 2.5, 3))
    k.add('stone', [st, a], 620)
    k.add('clamp', [bar([(-.15, -.088, .47), (-.15, -.105, .47), (-.13, -.115, .60), (-.13, -.095, .605)], .011, 2, square=True)], 60, sharp=None)
    k.add('earth', [block((.02, 0, -.06), (.60, .20, .10), seed=3, vx=.012, chips=0, mat=m.earth)], 90, sharp=None)


@piece('cross_ring', 'stone', 5, stretch=.45)
def cross_ring(k):
    t = .065
    arms = [S.box('v', (0, 0, .78), (.15, 2 * t, 1.42), taper=.86), S.box('h', (0, 0, 1.08), (.78, 2 * t, .14)), S.box('e1', (-.37, 0, 1.08), (.06, 2 * t + .02, .19)), S.box('e2', (.37, 0, 1.08), (.06, 2 * t + .02, .19)), S.box('e3', (0, 0, 1.47), (.18, 2 * t + .02, .06)),
            S.box('ft', (0, 0, .06), (.46, .20, .24)), S.box('ft2', (0, 0, .20), (.32, .17, .10), taper=.8)]
    rg = hoop(.265, 0, .085, .08, seg=40, rot=(90, 0, 0), loc=(0, 0, 1.08), wob=.004)
    st = K.fuse(arms + [rg, S.ball('boss', (0, -.05, 1.08), (.075, .06, .075))], .0095, 'stone', 1, m.slate)
    K.boolean(st, [S.ball('bk', (.40, 0, 1.24), (.10, .2, .12), (0, 40, 0)), S.ball('bk2', (.20, 0, 1.31), (.07, .2, .06))])
    K.remesh(st, .0095)
    K.erode(st, .8, .45, 32, 70)
    S.place(st, (0, 0, 0), (-1, -4.5, 0))
    k.add('stone', st, 1100)
    r = S.rng(4)
    n = [S.nail('n', (x - .085, y, z), (0, 1, 0), .10, .024, seed=i, mat=m.iron) for i, (x, y, z) in enumerate(((0, -.125, 1.07), (-.27, -.10, 1.06), (.17, -.10, 1.09)))]
    k.add('nails', n, 140, sharp=None)
    ch = [(-.36, -.115, 1.05), (-.26, -.14, .84), (-.10, -.145, .74), (.06, -.14, .83), (.09, -.12, 1.03)]
    k.add('chain', S.chain('ch', ch, .05, .009, ring=10, mat=m.iron), 420, texel=.7, sharp=None)
    b = S.lathe('b', [(.006, 0), (.022, -.004), (.03, -.03), (.034, -.065), (.055, -.095), (.05, -.098)], 20, loc=(-.10, -.15, .735), mat=m.bronze_s)
    k.add('bell', b, 90, texel=1.2)


@piece('waypoint', 'stone', 11)
def waypoint(k):
    """Ring radii follow the light ring of the engine: circles at 1.29, 0.87 and 0.78 m, sixteen nails between 0.93 and 1.23."""
    H = .165
    out = []
    r = S.rng(8)
    for i in range(12):                                                  # outer kerb, some stones sunk
        a = (i + .5) / 12 * 2 * math.pi
        out.append(_sector(1.33, 1.49, a, 2 * math.pi / 12 - .012, -.05, H - .02 + r.normal(0, .006) - (.03 if i in (2, 7) else 0), 200 + i, m.stone_dk))
    for i in range(8):
        a = (i + .1) / 8 * 2 * math.pi
        out.append(_sector(.90, 1.25, a, 2 * math.pi / 8 - .010, -.02, H + r.normal(0, .003), 230 + i, m.stone if i % 2 else m.stone_lt))
    for i in range(5):
        a = (i + .3) / 5 * 2 * math.pi
        out.append(_sector(.17, .75, a, 2 * math.pi / 5 - .016, -.02, H + r.normal(0, .003), 260 + i, m.stone_lt if i % 2 else m.stone))
    k.add('stones', out, 1500, voxel=.022)
    bed = S.lathe('bed', [(1.40, 0), (1.40, H - .035), (.001, H - .035)], 48, smooth_profile=False, mat=m.stone_dk)
    k.add('bed', rough(bed, .022, .003, 9, 2), 300, texel=.6)
    br = [hoop(rr, H - .012, .03, w, seg=72, wob=.0015, seed=i, mat=m.bronze) for i, (rr, w) in enumerate(((1.29, .045), (.87, .028), (.785, .028)))]
    k.add('rings', br, 900, texel=.9)
    n = []
    for i in range(16):                                                  # nails laid into the ring, points to the middle
        a = i / 16 * 2 * math.pi
        d = np.array([math.cos(a), math.sin(a), 0])
        if i == 5:
            continue
        n.append(S.nail('n', d * 1.215 + (0, 0, H + .004), -d, .29, .034, bend=.05, seed=i, mat=m.iron))
    k.add('nails', n, 620, sharp=None)
    # the hub: a bell seen from below
    hub = S.lathe('hub', [(.155, H - .03), (.155, H + .008), (.135, H + .018), (.115, H + .002), (.06, H - .002), (.045, H + .026), (.001, H + .030)], 40, mat=m.bronze)
    k.add('hub', rough(hub, .006, .002, 14, 3, 5), 300, texel=1.2)
    c = Candles(k)
    c.pool((1.02, -.62, H - .002), .10, 4, h=.014)
    c.pool((-.95, .80, H - .002), .07, 6, h=.012)
    c.finish(tris=90, vx=.008, mat=m.wax_dk)


def _sector(r0, r1, a, da, z0, z1, seed, mat):
    t = np.linspace(a - da / 2, a + da / 2, max(4, int(da / .12)))
    o = [(math.cos(x) * r1, math.sin(x) * r1) for x in t] + [(math.cos(x) * r0, math.sin(x) * r0) for x in t[::-1]]
    ob = _prism([(x, y, z) for z in (z0, z1) for x, y in o], len(o))
    set_mat(ob, mat)
    K.remesh(ob, .014)
    K.smooth(ob, 2)
    K.displace(ob, .008, 3, 2, seed, vector=True)
    K.chip(ob, 14, (.02, .07), .4, seed + 1)
    K.displace(ob, .004, 16, 1, seed + 3, 'pits')
    return ob


@piece('shrine', 'organic', 9)
def shrine(k):
    """An upturned bell full of fire on a wax-drowned pillar, held by five great nails."""
    st = [block((x, y, -.03), (.56, .56, .20), (0, 0, 0), 300 + i, vx=.013, chips=16, mat=m.stone_dk) for i, (x, y) in enumerate(((-.29, -.29), (.29, -.29), (-.29, .29), (.29, .29)))]
    k.add('step', st, 340, voxel=.026)
    pl = [S.lathe('p', [(.40, .15), (.40, .24), (.33, .30), (.27, .36), (.255, .72), (.30, .80), (.36, .86), (.36, .93), (.001, .93)], 8, smooth_profile=False, mat=m.stone)]
    pl += [S.tube('rib', [(math.cos(a) * .30, math.sin(a) * .30, .28), (math.cos(a) * .26, math.sin(a) * .26, .5), (math.cos(a) * .28, math.sin(a) * .28, .82)], [.05, .036, .05], seg=10) for a in np.arange(8) * math.pi / 4 + .39]
    p = fused(pl, .0125, 6, .8, .55, 60, 'pillar', m.stone)
    k.add('pillar', p, 900)
    bell = S.lathe('bell', [(.05, .90), (.10, .905), (.17, .95), (.20, 1.03), (.225, 1.16), (.27, 1.27), (.375, 1.385), (.40, 1.43)], 56, .010, 3, thick=.035, mat=m.bronze)
    K.remesh(bell, .010)
    for z in (1.12, 1.30):
        S.deform(bell, lambda p, n, z=z: p + n * (np.exp(-((p[:, 2] - z) / .012) ** 2) * .008)[:, None])
    K.dent(bell, 8, (.05, .10), .14, 4)
    K.boolean(bell, [S.extrude('cr', [(-.02, -.2), (.02, -.2), (.02, .2), (-.02, .2)], [(.40, -.20, 1.46), (.36, -.16, 1.32), (.30, -.16, 1.22), (.27, -.10, 1.10)], scale=[1.3, .8, .7, .15])])
    k.add('bell', bell, 760, texel=1.2)
    r = S.rng(3)

    def coal(i, a, d, s, mat):
        o = S.ball('c', (0, 0, 0), (.055 * s, .046 * s, .038 * s), seg=12, mat=mat)
        K.displace(o, .02 * s, 14, 2, i, vector=True)
        return S.place(o, (math.cos(a) * d, math.sin(a) * d, 1.300 + (1 - (d / .28) ** 2) * .035), (r.uniform(-25, 25), r.uniform(-25, 25), r.uniform(0, 360)))
    bed = [S.lathe('bed', [(.295, 1.285), (.15, 1.31), (.001, 1.315)], 24, mat=m.ember)]
    bed += [coal(i, i * 2.39996, .275 * math.sqrt((i + .5) / 62), r.uniform(.72, 1.05), m.coal if i % 9 else m.ember) for i in range(62)]
    k.add('coals', bed, 100, sharp=None, cage=.055, low=S.lathe('coals_low', [(.30, 1.288), (.21, 1.328), (.11, 1.345), (.001, 1.350)], 18), texel=1.5)
    k.add('lumps', [coal(80 + i, a, d, 1.35, m.coal) for i, (a, d) in enumerate(((.2, .20), (1.4, .14), (2.6, .22), (3.6, .16), (4.5, .09), (5.4, .21)))], 170, sharp=None)
    k.flame((0, 0, 1.33))
    nails = []
    for i in range(5):                                                   # the crown
        a = i / 5 * 2 * math.pi + .32
        d = np.array([math.cos(a), math.sin(a), 0])
        top = d * (.36 + .05 * (i % 2)) + (0, 0, 2.27 - (.22 if i == 1 else 0) - .06 * (i % 3))
        foot = d * .47 + (0, 0, .13)
        mid = d * .52 + (0, 0, 1.30)
        nails.append(bar([foot, d * .50 + (0, 0, .8), mid, d * .47 + (0, 0, 1.8), top], [.05, .05, .044, .030, .006], i, square=True, twist=20, sub=26))
        nails.append(bar([d * .455 + (0, 0, .11), d * .455 + (0, 0, .155), d * .46 + (0, 0, .20)], [.095, .10, .06], i + 9, square=True, sub=5))
    k.add('nails', nails, 760)
    k.add('ring', [hoop(.485, 1.20, .035, .05, seg=48, wob=.008, mat=m.iron)], 200, sharp=None)
    c = Candles(k)
    for i, (x, y, rr, h) in enumerate(((-.36, -.42, .036, .13), (-.25, -.48, .03, .08), (-.46, -.32, .028, .06), (.44, -.36, .034, .10), (.40, -.47, .026, .05))):
        c.add((x, y, .16), rr, h, i, long=(.05, .16) if i in (1, 4) else None)
    c.pool((-.36, -.42, .158), .17, 5, h=.02)
    c.pool((.42, -.42, .158), .13, 8, h=.02)
    c.wax.append(S.wax_drips('run', [(math.cos(a) * .37, math.sin(a) * .37, .92) for a in (3.6, 3.9, 4.25, 4.5, 4.9, 5.3, .4, 1.6, 2.6)], (.12, .60), (.018, .034), 7))
    c.finish(tris=900, vx=.0085, texel=1.1)


@piece('portal_frame', 'organic', 10)
def portal_frame(k):
    """Pointed arch, 2.05 m clear. Its voussoirs are pinned with nails that all point at the opening."""
    out = []
    W, D = 1.02, .62
    leg = 1.90
    path = [(-1, z) for z in np.linspace(.18, leg, 5)[:-1]]
    r = S.rng(4)
    for s in (-1, 1):
        z = .20
        for i, h in enumerate((.46, .40, .44, .40)):
            out.append(block((s * (W + .135), r.normal(0, .015), z), (.27 + r.uniform(-.015, .02), D * r.uniform(.94, 1.04), h - .012), (r.normal(0, .8), r.normal(0, .8), r.normal(0, 1.5)), 400 + i * 2 + s, vx=.014, chips=22, mat=(m.stone_dk, m.stone, m.stone)[(i + (s > 0)) % 3]))
            z += h
        # arch: centre of the arc on the other side
        cx, R = -s * .55, 1.57 + .135
        a0, a1 = 0.0, math.acos(.55 / 1.62) - .03
        n = 6
        for i in range(n):
            if s > 0 and i == n - 2:
                continue                                                 # one stone has fallen, iron holds the gap
            a = a0 + (a1 - a0) * (i + .5) / n
            p = np.array([cx + s * R * math.cos(a), 0, z + R * math.sin(a) * .93])
            o = block((0, 0, -.14), ((a1 - a0) * R / n - .012, D * r.uniform(.92, 1.03), .28), (0, 0, 0), 430 + i * 2 + s, vx=.014, chips=22, mat=(m.stone, m.stone_dk, m.stone_lt)[i % 3])
            S.place(o, p, (0, -math.degrees(math.pi / 2 - a) * -s if s > 0 else -math.degrees(math.pi / 2 - a), 0))
            out.append(o)
    k.add('ribs', out, 2600)
    top = leg + 1.62 * .93 * math.sin(math.acos(.55 / 1.62))
    key = block((0, 0, 3.20), (.30, .72, .36), (0, 0, 0), 460, vx=.013, chips=20, taper=1.25, mat=m.stone_dk)
    k.add('key', key, 220)
    sill = [block((x, 0, -.03), (w, .78, .22), (0, 0, 0), 470 + i, vx=.014, chips=18, mat=m.stone_dk) for i, (x, w) in enumerate(((-1.03, .52), (1.03, .52)))] + [block((x, 0, -.05), (.50, .70, .10), (0, 0, 0), 480 + i, vx=.014, chips=14, mat=m.stone) for i, x in enumerate((-.51, 0, .51))]
    k.add('sill', sill, 520)
    nails = []
    for s in (-1, 1):
        for i, z in enumerate((.55, 1.0, 1.42, 1.80)):
            nails.append(S.nail('n', (s * (1.02 + .30), (-1) ** i * .10, z), (-s, 0, .08), .52, .055, bend=.05, seed=i, mat=m.iron))
        for i, a in enumerate((.22, .52, .84, 1.08)):
            cx, R = -s * .55, 1.57
            d = np.array([s * math.cos(a), 0, math.sin(a) * .93])
            p = np.array([cx, 0, 1.90]) + d * R
            nails.append(S.nail('n', p + unit(d) * .33 + (0, (-1) ** i * .08, 0), -unit(d), .56, .055, bend=.05, seed=i + 9, mat=m.iron))
    k.add('nails', nails, 900, sharp=None)
    k.add('strap', [bar([(.62, -.05, 2.92), (.50, -.05, 3.13), (.30, -.03, 3.30)], .022, 5, square=True), bar([(.66, .14, 2.88), (.50, .16, 3.14), (.28, .12, 3.33)], .02, 6, square=True)], 90, sharp=None)
    ch = [(-1.10, -.36, 2.10), (-1.16, -.40, 1.55), (-1.10, -.41, 1.05), (-1.18, -.42, .55), (-1.02, -.42, .20)]
    k.add('chain', S.chain('ch', ch, .085, .015, ring=10, mat=m.iron), 520, texel=.7, sharp=None)
    c = Candles(k)
    c.wax.append(S.wax_drips('w', [(1.20 + .05 * i, -.335, .20) for i in range(-3, 3)], (.05, .15), (.014, .026), 6))
    c.pool((1.10, -.33, .188), .11, 3, h=.022)
    for i, (x, h) in enumerate(((1.12, .09), (1.02, .05), (1.21, .06))):
        c.add((x, -.35 + .03 * i, .19), .03, h, i + 60, lit=False)
    c.finish(tris=220, vx=.008, mat=m.wax_dk)
