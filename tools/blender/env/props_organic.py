"""Props kit: wax, bone, bark, earth and clay."""
from props_lib import *  # noqa: F401, F403


@piece('urn', 'organic', 5)
def urn(k):
    prof = [(.10, 0), (.125, .012), (.12, .04), (.105, .06), (.17, .14), (.222, .27), (.228, .33), (.205, .41), (.13, .475), (.105, .50), (.103, .535)]
    body = S.lathe('body', prof, 56, .006, 3, mat=m.clay)
    K.remesh(body, .006)
    K.displace(body, .004, 5, 3, 4, vector=True)
    for z, w in ((.20, .006), (.375, .007)):                                 # thumbed ridges
        S.deform(body, lambda p, n, z=z, w=w: p + n * (np.exp(-((p[:, 2] - z) / .011) ** 2) * w * (1 + .5 * np.sin(np.arctan2(p[:, 1], p[:, 0]) * 26)))[:, None])
    K.chip(body, 14, (.012, .035), .4, 6)
    crack = [S.tube('cr', [(.23 * math.cos(a), .23 * math.sin(a), z) for a, z in zip(np.linspace(-2.0, -1.2, 6), (.42, .36, .37, .29, .27, .19))], .0055, seg=4, sub=30)]
    K.displace(crack[0], .012, 14, 2, 5, vector=True)
    K.boolean(body, crack)
    k.add('body', body, 620)
    # cloth lid tied down with cord and sealed with wax
    lid = S.lathe('lid', [(.112, .485), (.128, .50), (.118, .535), (.112, .56), (.095, .59), (.05, .604), (.002, .606)], 40, .008, 5, mat=m.linen_dk)
    K.remesh(lid, .005)
    K.displace(lid, .007, 16, 3, 7, 'ridged', stretch=(1, 1, .25))
    k.add('lid', lid, 260)
    k.add('cord', [S.rope('cord', [(math.cos(a) * (.121 + .001 * i), math.sin(a) * (.121 + .001 * i), .528 + i * .013) for a in np.linspace(0, 6.3, 18)], .0095, mat=m.rope) for i in range(2)], 240, sharp=None)
    c = Candles(k)
    c.pool((0, 0, .590), .112, 3, h=.026)
    c.wax.append(S.wax_drips('d', [(math.cos(a) * .106, math.sin(a) * .106, .590) for a in (4.0, 4.35, 5.2, 1.2)], (.08, .26), (.012, .019), 4))
    c.finish(tris=260, vx=.005, mat=m.wax_dk)
    k.add('nail', S.nail('n', (.012, 0, .652), (-.1, .05, -1), .13, .026, seed=2, mat=m.iron), 60)


def _shard(k, outline, zmid, ridge, seed, rim=False):
    """A sherd of the urn: a ragged outline bent onto the wall of the pot, lying hollow side down."""
    R = .226
    o = S.plate('sh', outline, .013, .0045, bevel=.002, wobble=.004, seed=seed, mat=m.clay)

    def curl(p, n):
        r = R - ((p[:, 2] - zmid) * 1.9) ** 2 * 2.2 - p[:, 1] + np.exp(-((p[:, 2] - ridge) / .010) ** 2) * .007 * (1 + .5 * np.sin(p[:, 0] * 118)) * (p[:, 1] < 0)
        a = p[:, 0] / R
        return np.stack([np.sin(a) * r, p[:, 2], np.cos(a) * r - R], 1)
    S.deform(o, curl)
    K.displace(o, .002, 30, 2, seed)
    K.chip(o, 12, (.008, .02), .4, seed + 1)
    p = co(o)
    set_co(o, p - (0, 0, p[:, 2].min()))
    k.add('sherd', o, 200 if rim else 230, bottom=False)


@piece('shard_urn_a', 'organic', 2)
def shard_urn_a(k):
    _shard(k, [(-.105, -.03), (-.055, -.075), (.01, -.055), (.075, -.07), (.10, .0), (.06, .045), (.02, .075), (-.05, .05), (-.085, .06)], 0, .015, 3)
    c = Candles(k)                                                       # a run of its sealing wax
    c.wax.append(S.tube('w', [(.02, .06, .044), (.03, .02, .052), (.035, -.02, .050)], [.008, .010, .011], seg=8))
    c.finish(tris=40, vx=.004)


@piece('shard_urn_b', 'organic', 2)
def shard_urn_b(k):
    _shard(k, [(-.075, -.045), (-.02, -.06), (.045, -.05), (.078, .0), (.055, .045), (-.01, .058), (-.06, .052)], -.03, .042, 8, True)
    k.add('cord', S.rope('cord', [(-.055, .045, .030), (-.015, .062, .040), (.03, .05, .038), (.06, .02, .02), (.07, -.03, .008)], .0075, mat=m.rope), 60, sharp=None)


@piece('candles_a', 'organic', 4)
def candles_a(k):
    c = Candles(k)
    for i, (x, y, r, h) in enumerate(((-.03, .03, .034, .205), (.075, .055, .029, .13), (-.115, -.005, .030, .115), (.03, -.075, .032, .085), (.155, -.02, .025, .06), (-.165, .075, .024, .05))):
        c.add((x, y, .008), r, h, 11 + i, drips=6)
    c.pool((0, 0, .006), .235, 3, (1.06, 1.06), h=.020, lobes=7)
    c.pool((.03, -.02, .016), .13, 6, (1.2, .8), h=.018)
    c.finish(tris=620, vx=.0052)


@piece('candles_b', 'organic', 4)
def candles_b(k):
    c = Candles(k)
    pts = ((-.24, .06, .036, .25), (-.14, .13, .033, .31), (-.30, -.05, .030, .13), (-.05, .14, .030, .19), (.27, .09, .034, .22), (.33, .0, .028, .12), (.20, .16, .028, .13), (-.18, -.11, .029, .08), (.25, -.13, .027, .07))
    for i, (x, y, r, h) in enumerate(pts):
        c.add((x, y, .010), r, h, 31 + i, drips=6)
    c.pool((-.17, .04, .008), .19, 3, (1.1, .95), h=.034, lobes=8)
    c.pool((.24, .03, .008), .16, 5, (.95, 1.1), h=.028, lobes=8)
    c.pool((.03, -.03, .006), .17, 8, h=.022)
    # a skull the wax has half swallowed: hood of wax over one side
    k.add('skull', S.skull('sk', (.055, -.045, .115), .215, yaw=-14, pitch=-4, seed=3, mat=m.bone), 420, texel=1.2, sharp=None)
    c.wax += [S.ball('h', (.075, -.005, .172), (.062, .070, .030)), S.tube('h1', [(.11, -.02, .172), (.137, -.05, .12), (.142, -.06, .04), (.150, -.07, .01)], [.018, .020, .018, .026]), S.tube('h2', [(.02, .0, .178), (-.022, -.04, .15), (-.03, -.06, .06), (-.04, -.07, .012)], [.012, .013, .013, .022]), S.tube('h3', [(.085, -.05, .185), (.090, -.115, .15), (.092, -.125, .11)], [.014, .012, .010])]
    c.add((.085, -.005, .188), .024, .06, 77, lit=False, drips=4)
    c.finish(tris=1150, vx=.006)
    k.add('nails', [S.nail('n', (-.05, -.19, .016), (.9, .4, 0), .15, .022, seed=2, mat=m.iron), S.nail('n', (.14, -.21, .016), (-.7, -.3, 0), .13, .022, seed=5, mat=m.iron)], 90, sharp=None)


@piece('candelabra', 'organic', 6)
def candelabra(k):
    ir = []
    for a in (-math.pi / 2, .52, 2.62):                                  # three clawed feet
        c, s = math.cos(a), math.sin(a)
        ir.append(bar([(0, 0, .24), (c * .10, s * .10, .20), (c * .20, s * .20, .07), (c * .27, s * .27, .018), (c * .30, s * .30, .035)], [.017, .018, .016, .019, .008], 3 + int(a * 3), square=True, sub=16))
    ir.append(bar([(0, 0, .20), (.006, 0, .55), (-.006, .004, .95), (0, 0, 1.34)], [.024, .019, .018, .021], 4, square=True, twist=900, sub=56))
    for z, r in ((.25, .036), (.70, .034), (1.02, .032)):
        ir.append(S.lathe('kn', [(.016, -.034), (r, -.012), (r, .012), (.016, .034)], 10, loc=(0, 0, z), mat=m.iron_dk))
    ir.append(hoop(.235, 1.30, .030, .010, seg=36, wob=.006, seed=3, mat=m.iron))
    cups = []
    c = Candles(k)
    H = (.165, .10, .19, .075, .135, .055)
    for i in range(6):
        a = i * math.pi / 3 + .2
        x, y = math.cos(a) * .235, math.sin(a) * .235
        ir.append(bar([(0, 0, 1.10), (x * .55, y * .55, 1.08), (x * .98, y * .98, 1.18), (x, y, 1.33)], [.012, .012, .011, .012], i, seg=7, sub=12))
        cups.append(S.lathe('cup', [(.016, 1.315), (.040, 1.335), (.062, 1.355), (.058, 1.362), (.03, 1.350), (.001, 1.349)], 14, .002, i, loc=(x, y, 0), mat=m.iron_dk))
        c.add((x, y, 1.352), .027, H[i], 50 + i, drips=6)
        n = (3, 2, 4, 2, 3, 1)[i]
        for j in range(n):                                               # wax stalactites
            b = a + (j - (n - 1) / 2) * .7
            px, py = x + math.cos(b) * .052, y + math.sin(b) * .052
            L = (.10, .20, .14, .26)[(i + j) % 4]
            c.wax.append(S.tube('st', [(px - math.cos(b) * .02, py - math.sin(b) * .02, 1.365), (px, py, 1.352), (px + .003, py, 1.352 - L * .5), (px, py, 1.352 - L)], [.011, .014, .010, .003], seg=7, sub=10))
        c.wax.append(S.ball('p', (x, y, 1.358), (.05, .05, .014), seg=12))
    cups.append(S.lathe('cup', [(.02, 1.33), (.06, 1.355), (.078, 1.38), (.073, 1.388), (.03, 1.372), (.001, 1.371)], 16, .002, 9, mat=m.iron_dk))
    c.add((0, 0, 1.374), .032, .20, 61, drips=8)
    c.wax += [S.ball('p', (0, 0, 1.382), (.062, .062, .016), seg=12)] + [S.tube('st', [(math.cos(b) * .055, math.sin(b) * .055, 1.39), (math.cos(b) * .072, math.sin(b) * .072, 1.375), (math.cos(b) * .070, math.sin(b) * .070, 1.375 - L)], [.012, .014, .004], seg=7, sub=9) for b, L in ((.3, .15), (2.0, .11), (3.9, .22), (5.2, .12))]
    k.add('iron', ir, 1500, sharp=None, texel=.9)
    k.add('cups', cups, 420, sharp=None)
    c.finish(tris=1250, vx=.0058)
    k.add('chain', S.chain('ch', [(.235, .05, 1.30), (.17, -.16, 1.17), (.02, -.24, 1.28), (-.10, -.25, 1.14), (-.20, -.13, 1.30)], .034, .006, ring=8, seg=5, mat=m.iron_dk), 340, texel=.5, sharp=None)


# --- trees -----------------------------------------------------------------------------------------------------------
def grow(r, p, d, rad, L, level, out, up=.12, crook=.42, kids=(3, 3, 2), n=6):
    """Crooked limb and its children: each entry of out = (points, radii, level)."""
    pts, rr, d = [np.array(p, float)], [rad], unit(d)
    for i in range(n):
        t = (i + 1) / n
        d = unit(d + r.normal(0, crook, 3) + (0, 0, up - .10 * level * t))
        pts.append(pts[-1] + d * L / n)
        rr.append(rad * (1 - .72 * t) if level else rad * (1 - .55 * t))
    out.append((pts, rr, level))
    if level < len(kids):
        for j in range(kids[level]):
            i = min(n - 1, 2 + int(j * (n - 2) / max(1, kids[level])) + (level == 0) * 1)
            a, b = unit(pts[i] - pts[i - 1]), unit(r.normal(0, 1, 3))
            side = unit(b - a * np.dot(a, b))
            grow(r, pts[i], a * .45 + side * .9 + (0, 0, .25 if level < 2 else 0), rr[i] * .72, L * r.uniform(.50, .72), level + 1, out, up, crook, kids, 5)


def _tree(k, spec, roots, seed, tris, vx):
    """spec = list of (points, radii, level). Thick wood is fused and gnarled, twigs stay thin tubes."""
    thick = [S.tube('t', p, r, seg=14 if lv == 0 else 9, sub=len(p) * 5) for p, r, lv in spec if max(r) > .040]
    thick += [S.tube('r', p, r, seg=9, sub=18) for p, r in roots]
    o = K.fuse(thick, vx, 'trunk', 2, m.bark)
    low = lambda p, n: np.clip(1.4 - p[:, 2] / 2.6, .12, 1)
    K.displace(o, .055, 2.6, 2, seed + 1, 'ridged', stretch=(1, 1, .16), mask=low)
    K.displace(o, .030, 9, 3, seed + 2, 'ridged', stretch=(1, 1, .14), mask=low)
    K.displace(o, .05, 1.8, 2, seed + 3, vector=True)
    k.add('trunk', o, tris[0], sharp=None, texel=1.0)
    tw = []
    for p, r, lv in spec:
        if max(r) <= .040:
            t = S.tube('tw', p, np.maximum(np.array(r), .0085), seg=5, sub=len(p) * 2, mat=m.bark)
            tw.append(K.displace(t, .012, 6, 2, seed + len(tw), vector=True) or t)
    k.add('twigs', tw, tris[1], sharp=None, texel=.45)


def _hung_bell(at, s, seed, mat=None):
    x, y, z = at
    b = S.lathe('b', [(.02, 0), (.05, -.008), (.078, -.05), (.090, -.13), (.115, -.20), (.150, -.25), (.142, -.258), (.105, -.20), (.001, -.15)], 26, .003, seed, mat=mat or m.bronze)
    c = [S.tube('cl', [(0, 0, -.12), (.01, 0, -.28)], [.008, .014], seg=7, mat=m.iron), S.ball('cb', (.01, 0, -.285), .024, seg=9, mat=m.iron)]
    return [S.place(o, (x, y, z), (5, -7, seed * 40), s) for o in [b] + c]


@piece('tree_dead_a', 'organic', 12, stretch=.45, ao_mul=.7)
def tree_dead_a(k):
    """The hanging tree: a wrung trunk, forked low, that the abbey hung with bells for the drowned."""
    r = S.rng(41)
    out = []
    tr = [(0, 0, -.10), (.05, .02, .35), (.16, -.06, .85), (.06, -.10, 1.35), (-.12, .0, 1.85), (-.16, .08, 2.3)]
    out.append((tr, [.36, .27, .225, .215, .23, .17], 0))
    for p, d, rad, L in (((-.16, .06, 2.15), (-.75, .15, .62), .150, 2.35), ((-.14, .06, 2.2), (.42, .55, .95), .140, 2.7), ((.03, -.08, 1.62), (1.0, -.30, .42), .125, 2.1), ((-.13, .02, 2.0), (-.15, -.95, .75), .110, 2.0)):
        grow(r, p, d, rad, L, 1, out, up=.13, crook=.30, kids=(0, 4, 2), n=7)
    roots = []
    for a, L in ((-2.7, 1.15), (-1.75, .95), (-.65, 1.25), (.35, .85), (1.3, 1.15), (2.35, .95)):
        c, s = math.cos(a), math.sin(a)
        roots.append(([(c * .10, s * .10, .52), (c * .30, s * .30, .20), (c * L * .55, s * L * .55, .06), (c * L * .8 - s * .14, s * L * .8 + c * .14, .03), (c * L, s * L, -.10)], [.17, .145, .095, .065, .03]))
    _tree(k, out, roots, 41, (2650, 1450), .030)
    ends = sorted((p[len(p) // 2 + 1] for p, q, lv in out if lv == 1), key=lambda p: p[0])
    metal, ro = [], []
    for i, (e, dz, s) in enumerate(((ends[0], .75, 1.5), (ends[-1], .55, 1.15), (ends[1], .95, 1.0))):
        e = np.array(e)
        metal += _hung_bell((e[0], e[1], e[2] - dz), s, i)
        ro += [S.tube('ro', [e + (0, 0, .05), e - (0, 0, dz * .5), e - (0, 0, dz - .01)], .013, seg=5, sub=6, mat=m.rope), S.tube('kn', [e + (.0, 0, -.06), e + (0, 0, .03)], [.03, .045], seg=6, sub=4, mat=m.rope)]
    k.add('bells', metal, 380, texel=1.1, sharp=None)
    k.add('ropes', ro, 130, texel=.5, sharp=None)
    k.add('nails', [S.nail('n', (.16 + math.cos(a) * .27, -.06 + math.sin(a) * .27, z), (-math.cos(a), -math.sin(a), -.25), .24, .036, seed=i, mat=m.iron) for i, (a, z) in enumerate(((-2.2, .95), (-1.6, 1.12), (-1.0, .90), (-1.4, .70), (-.4, 1.2)))], 190, sharp=None)


@piece('tree_dead_b', 'organic', 9, stretch=.45)
def tree_dead_b(k):
    """Split by frost: one half stands, the other has torn away and hangs."""
    r = S.rng(17)
    out = [([(0, 0, -.10), (-.05, .03, .45), (-.18, .02, 1.0), (-.10, -.08, 1.55), (.06, -.10, 2.05)], [.28, .20, .165, .15, .11], 0)]
    for p, d, rad, L in (((.04, -.10, 1.95), (.55, -.25, 1.0), .100, 2.0), ((-.14, -.03, 1.35), (-1.0, .30, .55), .095, 1.8), ((.0, -.10, 1.80), (.10, .95, .75), .080, 1.6)):
        grow(r, p, d, rad, L, 1, out, up=.12, crook=.32, kids=(0, 4, 2), n=6)
    # torn limb: leaves the trunk at a wound and rests its twigs on the floor
    out.append(([(-.02, .0, .95), (.30, -.18, .92), (.72, -.42, .55), (1.05, -.62, .16), (1.35, -.75, .05)], [.105, .085, .070, .055, .03], 1))
    for q, e in (((.72, -.42, .55), (.95, -.05, .20)), ((.95, -.56, .28), (1.10, -1.1, .06)), ((.45, -.26, .80), (.55, -.75, .40))):
        out.append(([q, (np.array(q) + e) / 2 + (0, 0, .10), e], [.034, .024, .010], 2))
    roots = [([(math.cos(a) * .08, math.sin(a) * .08, .40), (math.cos(a) * .24, math.sin(a) * .24, .15), (math.cos(a) * L * .7, math.sin(a) * L * .7, .04), (math.cos(a) * L, math.sin(a) * L, -.08)], [.12, .105, .06, .025]) for a, L in ((-2.4, .85), (-1.3, .7), (.1, .75), (1.2, .9), (2.6, .75))]
    _tree(k, out, roots, 17, (2050, 1150), .026)
    k.add('wound', [S.place(S.plate('sp', [(-.05, 0), (.04, 0), (.035, .25), (.01, .42), (-.03, .30)], .02, .010, wobble=.008, seed=i, mat=m.woodz), (-.08 + .05 * i, -.10 + .03 * i, 1.0 - .05 * i), (18 - 8 * i, 24 + 14 * i, 0)) for i in range(3)], 110)
    rag = [(-.62, .20, 1.98), (-.70, .22, 2.0), (-.80, .24, 2.03)]
    k.add('chain', S.chain('ch', [(-.10, -.18, 1.62), (-.24, -.17, 1.40), (-.10, -.25, 1.22), (.04, -.20, 1.50), (.02, -.24, .95), (.02, -.24, .62)], .085, .015, ring=8, seg=5, mat=m.iron), 380, texel=.5, sharp=None)


@piece('stump', 'organic', 5, stretch=.3)
def stump(k):
    r = S.rng(6)
    body = [S.lathe('b', [(.44, -.06), (.36, .06), (.29, .20), (.265, .38), (.26, .52), (.001, .53)], 48, .05, 5)]
    for a in (-2.6, -1.5, -.5, .6, 1.7, 2.6):
        L = r.uniform(.40, .50)
        body.append(S.tube('r', [(math.cos(a) * .16, math.sin(a) * .16, .30), (math.cos(a) * .30, math.sin(a) * .30, .13), (math.cos(a) * L, math.sin(a) * L, .02), (math.cos(a + .2) * (L + .05), math.sin(a + .2) * (L + .05), -.06)], [.10, .10, .065, .03], seg=9, sub=14))
    o = K.fuse(body, .0125, 'stump', 1, m.bark)
    K.displace(o, .045, 4, 2, 3, 'ridged', stretch=(1, 1, .18), mask=lambda p, n: (np.abs(n[:, 2]) < .7) * 1.0)
    K.displace(o, .022, 13, 3, 4, 'ridged', stretch=(1, 1, .16), mask=lambda p, n: (np.abs(n[:, 2]) < .7) * 1.0)
    cut = S.box('c', (.20, .10, .60), (.5, .7, .26), (0, 24, 20))           # felled in two strokes, the rest tore
    K.displace(cut, .02, 6, 2, 3, vector=True)
    K.boolean(o, cut)
    face = np.array([math.sin(math.radians(24)) * math.cos(math.radians(20)), math.sin(math.radians(24)) * math.sin(math.radians(20)), math.cos(math.radians(24))])
    K.displace(o, .012, 9, 2, 8, 'ridged', stretch=(.3, 1, 1), mask=lambda p, n: (n @ face > .93) * (p[:, 2] > .3) * 1.0)
    o.data.materials.append(m.woodz)                                      # the axe stroke shows pale heartwood
    nr = np.empty(len(o.data.polygons) * 3)
    o.data.polygons.foreach_get('normal', nr)
    cz = np.empty(len(o.data.polygons) * 3)
    o.data.polygons.foreach_get('center', cz)
    o.data.polygons.foreach_set('material_index', ((nr.reshape(-1, 3) @ face > .86) & (cz.reshape(-1, 3)[:, 2] > .30)).astype(np.int32))
    k.add('stump', o, 1050, sharp=60)
    top = S.lathe('top', [(.235, .515), (.225, .540), (.001, .545)], 48, .05, 5, mat=m.woodz)
    K.remesh(top, .006)
    S.deform(top, lambda p, n: p + np.outer((n[:, 2] > .5) * (np.sin((np.hypot(p[:, 0] + .03, p[:, 1]) + noise.fbm(p, 5, 2, 3) * .02) * 210) * .0022), (0, 0, 1)))
    cut2 = S.box('c', (.20, .10, .60), (.5, .7, .26), (0, 24, 20))
    K.boolean(top, cut2)
    k.add('rings', top, 150)
    k.add('splinters', [S.place(S.plate('sp', [(-.028, 0), (.026, 0), (.02, .07), (.004, L), (-.018, .06)], .014, .006, wobble=.004, seed=i, mat=m.woodz), (x, y, .47), (r.normal(0, 8), r.normal(4, 8), r.uniform(-30, 30))) for i, (x, y, L) in enumerate(((.02, -.12, .15), (-.01, -.05, .11), (-.02, .03, .17), (-.05, .10, .12), (.05, -.17, .09), (-.06, .16, .10)))], 160)
    # offering: nails hammered round the rim, a chain and a burnt-down candle
    k.add('nails', [S.nail('n', (math.cos(a) * .17, math.sin(a) * .17, .63), (0, 0, -1), .15, .026, seed=i, mat=m.iron) for i, a in enumerate((2.1, 2.7, 3.3, 3.9))], 160, sharp=None)
    k.add('chain', S.chain('ch', [(-.24, -.17, .50), (-.30, -.22, .30), (-.16, -.36, .14), (.10, -.42, .10), (.28, -.46, .03), (.40, -.36, .02)], .062, .011, ring=8, seg=5, mat=m.iron), 420, texel=.5, sharp=None)
    c = Candles(k)
    c.add((-.10, -.06, .545), .034, .05, 3, lit=False, long=(.05, .15))
    c.pool((-.10, -.06, .545), .085, 4, h=.016)
    c.finish(tris=180, vx=.006, mat=m.wax_dk)


# --- the dead --------------------------------------------------------------------------------------------------------
def long_bone(a, b, r, seed=0):
    """Bone with knuckled ends."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    s = unit(np.cross(d, (.2, .1, 1)))
    o = [S.tube('b', [a, a + (b - a) * .15, (a + b) / 2 + s * r * .5, b - (b - a) * .15, b], [r * 1.35, r * .85, r * .72, r * .85, r * 1.4], seg=9, sub=12)]
    for e in (a, b):
        for q in (-1, 1):
            o.append(S.ball('k', e + s * r * .75 * q, r * 1.05, seg=9))
    return o


def rib_cage(c, R, n, seed, up=(0, 0, 1), axis=(1, 0, 0), L=.30, arc=(20, 160), r=.009):
    """Half-open ribs along an axis; up = side the ribs bulge to."""
    q = S.rng(seed)
    c, ax, up = np.asarray(c, float), unit(axis), unit(up)
    s = np.cross(ax, up)
    o = []
    for i in range(n):
        t = i / (n - 1)
        w = R * (.72 + .5 * math.sin(math.pi * (.2 + .6 * t)))
        for side in (0, 1):
            a = np.radians(np.linspace(8, q.uniform(arc[0] + 90, arc[1]), 8))
            if side:
                a = -a
            p = [c + ax * (L * (t - .5) + .03 * j / 8) + (-up * math.cos(x) * .85 + s * math.sin(x)) * w for j, x in enumerate(a)]
            o.append(S.tube('rib', p, [r * 1.3] + [r] * 6 + [r * .7], seg=6, sub=14))
    return o


@piece('corpse_a', 'organic', 6, stretch=.3)
def corpse_a(k):
    """Shrouded, roped and nailed down; one arm has worked itself free. Head at -X."""
    b = [S.ball('head', (-.74, .02, .135), (.115, .10, .115)), S.ball('chest', (-.40, .02, .155), (.26, .205, .135)), S.tube('neck', [(-.68, .02, .13), (-.52, .02, .15)], [.075, .13]), S.ball('hip', (.04, .0, .135), (.19, .175, .115)), S.tube('belly', [(-.36, .02, .14), (.05, 0, .125)], [.17, .15]),
         S.tube('l1', [(.05, .08, .13), (.42, .10, .175), (.76, .055, .10)], [.105, .085, .062]), S.tube('l2', [(.05, -.08, .12), (.44, -.07, .125), (.78, -.04, .09)], [.105, .080, .060]), S.ball('ft', (.84, .01, .115), (.06, .115, .105)), S.tube('a1', [(-.56, .20, .13), (-.25, .25, .10), (.0, .16, .19)], [.06, .055, .05])]
    o = K.fuse(b, .0115, 'body', 3, m.linen)
    # cloth bridges the hollows, then wrinkles between the ropes
    K.smooth(o, 6, .5)
    ties = np.array([-.62, -.22, .22, .60])
    S.deform(o, lambda p, n: p - n * (np.exp(-((p[:, 0:1] - ties) / .035) ** 2).sum(1) * .024)[:, None])
    K.displace(o, .034, 6.5, 3, 4, 'ridged', stretch=(.35, 1.2, 1.2))
    K.displace(o, .013, 17, 2, 6, 'ridged', stretch=(.4, 1.2, 1.2))
    S.deform(o, lambda p, n: np.column_stack([p[:, 0], p[:, 1] * (1 + .16 * np.clip(1 - p[:, 2] / .06, 0, 1)), np.maximum(p[:, 2], -.005)]))
    k.add('shroud', o, 1500, sharp=None)
    ro = []
    for i, x in enumerate(ties):
        ry, rz = ((.10, .125), (.185, .245), (.165, .215), (.125, .175))[i]
        a = np.linspace(-.35, math.pi + .35, 12)
        ro.append(S.rope('r', [(x + .02 * math.sin(3 * t + i), math.cos(t) * (ry + .035), max(.012, math.sin(t) * rz + .035)) for t in a], .0125, mat=m.rope))
    ro.append(S.rope('r', [(-.62, .03, .165), (-.40, .02, .295), (-.22, .02, .285), (.0, .0, .25), (.22, -.02, .25), (.60, .0, .20)], .011, mat=m.rope))
    k.add('rope', ro, 700, texel=.7, sharp=None)
    # torn hem trailing on the floor, stained dark
    k.add('hem', S.cloth('hem', [[(-.55, -.13, .07), (-.2, -.17, .09), (.25, -.15, .08), (.70, -.09, .06)], [(-.55, -.24, .018), (-.2, -.29, .022), (.25, -.27, .020), (.72, -.20, .018)], [(-.50, -.33, .010), (-.15, -.40, .012), (.30, -.36, .010), (.70, -.27, .010)]], res=(80, 34), folds=9, fold_amp=.012, torn=.35, rips=5, thick=.012, seed=6, mat=m.linen_dk), 380, sharp=None)
    arm = [S.tube('ar', [(-.52, .20, .11), (-.38, .36, .05), (-.16, .41, .035)], [.036, .032, .024], seg=10, sub=12, mat=m.skin), S.hand('hd', (-.15, .41, .035), (1, -.12, 0), (0, 0, -1), .185, curl=28, thin=.6, seed=4, mat=m.skin)]
    k.add('arm', arm, 420, sharp=None, texel=1.1)
    k.add('nails', [S.nail('n', p, d, .22, .034, seed=i, mat=m.iron) for i, (p, d) in enumerate((((-.40, -.02, .37), (.1, .1, -1)), ((-.08, .06, .33), (-.1, .0, -1)), ((.42, .10, .33), (.05, -.1, -1)), ((.62, -.22, .16), (-.3, .3, -1))))], 170, sharp=None)
    k.add('bell', [S.place(q, (.86, -.02, .215), (0, 62, 20)) for q in _hung_bell((0, 0, 0), .55, 0, m.bronze_s)], 170, sharp=None)


@piece('corpse_b', 'organic', 5, stretch=.3)
def corpse_b(k):
    """A chorister on his back where he fell: the robe has sunk onto the bones, the ribs show, one hand still holds its bell. Head at -X."""
    b = [S.ball('chest', (-.30, .02, .085), (.23, .20, .115)), S.ball('belly', (-.05, .03, .06), (.20, .16, .075)), S.ball('hip', (.13, .03, .075), (.17, .19, .085)), S.ball('hood', (-.66, .03, .035), (.20, .18, .050)),
         S.tube('neck', [(-.62, .02, .04), (-.44, .02, .08)], [.13, .15]), S.tube('s1', [(-.42, -.14, .11), (-.45, -.27, .075), (-.39, -.36, .05)], [.080, .068, .070]), S.tube('s2', [(-.42, .18, .11), (-.52, .30, .07), (-.62, .345, .045)], [.080, .066, .068])]
    o = K.fuse(b, .0115, 'robe', 2, m.ox_dk)
    hole = S.ball('h', (-.28, .01, .215), (.205, .150, .150), (0, 0, 6), 22)
    K.displace(hole, .05, 9, 2, 3, vector=True)
    S._fix(hole)
    K.boolean(o, hole)                                                   # rotted open over the ribs
    K.remesh(o, .0105)
    K.displace(o, .026, 7, 3, 14, 'ridged', stretch=(.6, 1.3, 1))
    K.displace(o, .010, 17, 2, 16, 'ridged', stretch=(.6, 1.3, 1))
    k.add('robe', o, 760, sharp=None)
    hem = [[(.04, -.21, .02), (.05, -.12, .135), (.06, .03, .150), (.06, .18, .135), (.05, .27, .02)],
           [(.24, -.34, .015), (.27, -.17, .225), (.26, .03, .085), (.28, .20, .165), (.25, .35, .012)],
           [(.42, -.38, .012), (.46, -.17, .285), (.42, .03, .045), (.48, .23, .175), (.44, .41, .012)],
           [(.54, -.36, .010), (.58, -.12, .120), (.53, .05, .020), (.60, .28, .080), (.56, .44, .010)],
           [(.62, -.31, .008), (.66, -.09, .030), (.62, .07, .010), (.68, .31, .030), (.63, .45, .008)]]
    k.add('skirt', S.cloth('sk', hem, res=(90, 70), folds=7, fold_amp=.016, torn=.42, rips=7, thick=.013, seed=9, mat=m.ox_dk), 430, sharp=None)
    bone = rib_cage((-.29, .02, .088), .145, 6, 3, up=(0, 0, 1), axis=(1, .05, 0), L=.29, arc=(74, 174), r=.0115)
    bone += [S.tube('st', [(-.40, .015, .225), (-.29, .02, .245), (-.20, .025, .225)], [.016, .013, .010], seg=7)]
    bone += long_bone((-.40, -.35, .05), (-.15, -.43, .03), .015) + long_bone((-.62, .345, .045), (-.76, .17, .028), .015)
    bone += long_bone((.55, -.14, .17), (.80, -.03, .045), .018) + long_bone((.57, .25, .10), (.83, .36, .035), .018)
    bone += [S.ball('f', (.845, -.03, .055), (.038, .045, .085), (0, -14, 8), 10), S.ball('f', (.87, .385, .045), (.040, .085, .034), (0, 0, -58), 10)]
    bone = K.fuse(bone, .0060, 'bones', 1, m.bone)
    k.add('bones', bone, 820, sharp=None, texel=1.0)
    k.add('hands', [S.hand('hd', (-.14, -.435, .03), (1, .15, .0), (0, 0, -1), .20, curl=34, thin=.45, seed=8, mat=m.bone), S.hand('hd', (-.765, .165, .028), (-.3, -1, .0), (0, 0, 1), .19, curl=28, thin=.45, seed=4, mat=m.bone)], 380, sharp=None)
    k.add('skull', S.place(S.skull('sk', (0, 0, 0), .235, seed=5, mat=m.bone), (-.665, -.01, .130), (-80, -46, 100)), 400, sharp=None, texel=1.3)
    k.add('bell', _hung_bell((.03, -.41, .115), .46, 3, m.bronze_s) + [S.nail('n', (.20, -.42, .016), (-.6, .4, 0), .16, .024, seed=1, mat=m.iron)], 170, sharp=None)


@piece('bones_pile', 'organic', 5, stretch=.3)
def bones_pile(k):
    r = S.rng(12)
    mound = S.lathe('m', [(.52, -.03), (.44, .02), (.28, .075), (.12, .115), (.001, .125)], 40, .05, 3, mat=m.earth)
    K.remesh(mound, .014)
    K.displace(mound, .05, 6, 3, 5, vector=True)
    S.place(mound, (0, 0, 0), (0, 0, 0), (1.05, .86, 1))
    k.add('mound', mound, 330, texel=.7, sharp=None)
    lb = []
    for i in range(17):
        a = i * 2.4 + r.normal(0, .3)
        d = .10 + .36 * math.sqrt((i + 1) / 17)
        z = .145 * (1 - d / .56) + .035
        L = r.uniform(.24, .40)
        t = a + r.uniform(.6, 2.2)
        c = np.array([math.cos(a) * d, math.sin(a) * d * .82, z + r.uniform(0, .02)])
        v = np.array([math.cos(t), math.sin(t), r.normal(0, .13)]) * L / 2
        lb += long_bone(c - v, c + v, r.uniform(.013, .019))
    lb += rib_cage((-.24, .16, .13), .115, 5, 4, up=(-.2, .1, 1), axis=(.8, .6, 0), L=.22, r=.0095)
    pv = [S.ball('p1', (.24, .20, .13), (.085, .035, .07), (20, 30, 40), 12), S.ball('p2', (.32, .12, .13), (.085, .035, .07), (-20, 20, 100), 12)]
    b = K.fuse(lb + pv, .0068, 'long', 1, m.bone)
    k.add('long', b, 1000, sharp=None)
    sk = [S.skull('s', p, s, yaw=y, pitch=q, jaw=j, seed=i, mat=m.bone) for i, (p, s, y, q, j) in enumerate((((.03, -.03, .215), .225, 12, -10, True), ((-.25, -.23, .095), .215, -38, 14, False), ((.33, -.18, .10), .21, 52, -20, False), ((.05, .27, .13), .205, 170, 10, False)))]
    k.add('skulls', sk, 1000, sharp=None, texel=1.15)
    k.add('iron', [S.nail('n', (.045, -.02, .345), (.05, .1, -1), .17, .03, seed=1, mat=m.iron), S.nail('n', (-.05, -.40, .03), (.8, .3, 0), .18, .026, seed=2, mat=m.iron), S.nail('n', (.46, .05, .03), (-.5, .8, 0), .16, .026, seed=3, mat=m.iron)], 130, sharp=None)


@piece('roots', 'organic', 6, stretch=.35)
def roots(k):
    """Roots that came up through the floor around a bell and would not let go."""
    r = S.rng(23)
    t = []
    for i in range(10):                                                  # they all come from one side, out of the ground and back into it: never a star
        y0 = -.62 + i * .135 + r.uniform(-.05, .05)
        x0, x1 = r.uniform(-1.14, -.72), r.uniform(.30, 1.16) if i % 4 else 1.16
        w = r.uniform(.034, .058) * (1.75 if i in (2, 5, 7) else 1)
        ph, am, dr = r.uniform(0, 6.28), r.uniform(.05, .13), r.uniform(-.16, .16) - y0 * .15
        n = 9
        pts, rad = [], []
        for j in range(n):
            f = j / (n - 1)
            hump = max(0, math.sin(f * 9.5 + ph)) ** 1.3
            z = -.045 + (w * 1.1 + hump * (.10 + w * 1.5)) * math.sin(math.pi * min(1, max(0, f * .92 + .06))) ** .5
            pts.append((x0 + (x1 - x0) * f, y0 + dr * f + am * math.sin(f * 6.5 + ph * 2), z))
            rad.append(w * (1.15 - .85 * f ** 1.4))
        t.append(S.tube('r', pts, rad, seg=9, sub=44))
        for q in range(2):                                               # forks
            j = int(r.integers(3, 7))
            a, s = np.array(pts[j]), r.choice((-1, 1))
            L = r.uniform(.22, .42)
            t.append(S.tube('s', [a, a + (L * .45, s * L * .30, .03), a + (L * .85, s * L * .42, -.01), a + (L * 1.15, s * L * .75, -.05)], [rad[j] * .62, rad[j] * .5, rad[j] * .34, rad[j] * .1], seg=7, sub=18))
    for a in (.5, 2.5, 4.3):                                              # three have closed over the bell
        c, q = math.cos(a), math.sin(a)
        t.append(S.tube('g', [(c * .40, q * .40 - .02, -.04), (c * .35, q * .35 - .02, .16), (c * .19, q * .19 - .02, .340), (-c * .10 + q * .1, -q * .10 - c * .1 - .02, .330), (-c * .30 + q * .1, -q * .30 - c * .1, .15)], [.060, .052, .042, .031, .015], seg=9, sub=24))
    o = K.fuse(t, .0125, 'roots', 1, m.bark)
    K.displace(o, .014, 9, 3, 3, 'ridged')
    K.displace(o, .035, 2.4, 2, 5, vector=True)
    k.add('roots', o, 2300, sharp=None)
    b = S.lathe('b', [(.04, .30), (.11, .285), (.155, .22), (.175, .10), (.215, .0), (.265, -.07), (.25, -.08), (.001, -.02)], 40, .006, 3, mat=m.bronze)
    K.remesh(b, .009)
    K.dent(b, 8, (.03, .08), .14, 4)
    k.add('bell', S.place(b, (.02, -.03, .06), (24, 16, 0)), 420, texel=1.1)
    k.add('skull', S.skull('s', (.62, -.36, .095), .21, yaw=30, pitch=-6, jaw=False, seed=3, mat=m.bone), 300, sharp=None)
    k.add('nails', [S.nail('n', p, d, .2, .032, seed=i, mat=m.iron) for i, (p, d) in enumerate((((-.42, -.20, .27), (.1, .2, -1)), ((-.62, .10, .22), (-.1, 0, -1)), ((.36, .28, .28), (.2, 0, -1))))], 120, sharp=None)


@piece('grave_mound', 'organic', 5, stretch=.3)
def grave_mound(k):
    r = S.rng(9)
    o = S.ball('m', (0, 0, -.05), (.40, .92, .27), seg=44, mat=m.earth)
    K.remesh(o, .0165)
    S.deform(o, lambda p, n: p - np.outer(np.exp(-(((p[:, 0] - .05) / .20) ** 2 + ((p[:, 1] + .05) / .34) ** 2)) * (p[:, 2] > 0) * .085, (0, 0, 1)))     # sunk where the lid gave way
    K.displace(o, .06, 4, 3, 5, vector=True)
    K.displace(o, .020, 14, 3, 6, 'billow')
    k.add('earth', o, 850, sharp=None)
    st, a = [], .3                                                        # field stones, whatever lay near: sunk, leaning, some gone
    i = 0
    while a < 6.2:
        L = r.uniform(.15, .36)
        if i not in (3, 8):
            w, h = r.uniform(.13, .19), r.uniform(.11, .20)
            st.append(block((math.cos(a) * .41 + r.normal(0, .015), math.sin(a) * .93 + r.normal(0, .02), -.055 - .15 * h), (L, w, h + .04), (r.normal(0, 13), r.normal(0, 9), math.degrees(math.atan2(.93 * math.cos(a), -.41 * math.sin(a))) + r.normal(0, 10)), 40 + i, vx=.0115, chips=16, wear=1.9, taper=r.uniform(.62, .85), mat=(m.slate, m.stone_dk, m.stone)[i % 3]))
        a += (L + r.uniform(.03, .16)) / math.hypot(.41 * math.sin(a), .93 * math.cos(a))
        i += 1
    k.add('stones', st, 1150, voxel=.022)
    mk = [beam((-.05, .74, .08), (.06, .66, .30), (.09, .04), 3, dark=True, ends=(0, .07), up=(0, -1, .2)), beam((-.20, .66, .21), (.24, .68, .235), (.075, .035), 4, ends=(.04, .02), up=(0, -1, .2))]
    k.add('marker', mk, 260)
    k.add('iron', [S.nail('n', (.01, .62, .225), (0, 1, 0), .10, .026, seed=3, mat=m.iron), S.nail('n', (-.12, -.25, .20), (.15, .1, -1), .24, .034, seed=4, mat=m.iron), S.nail('n', (.14, -.12, .18), (-.1, .1, -1), .22, .034, seed=5, mat=m.iron), S.nail('n', (.02, .16, .20), (.1, -.1, -1), .22, .034, seed=6, mat=m.iron)], 190, sharp=None)
    k.add('bell', _hung_bell((.02, -.55, .27), .62, 2, m.bronze_s), 210, sharp=None)
    k.add('rope', S.rope('r', [(-.12, -.25, .17), (.0, -.20, .125), (.14, -.12, .15), (.10, .04, .11), (.02, .16, .17)], .010, mat=m.rope), 170, texel=.6, sharp=None)


@piece('well', 'organic', 12, stretch=.25)
def well(k):
    """The well froze with the choir in it: a bell chain runs taut into black ice."""
    r = S.rng(31)
    for course, (R, z, h, n) in enumerate(((.79, -.03, .30, 11), (.765, .265, .25, 12))):
        st = []
        for i in range(n):
            a = (i + .5 * course) / n * 6.283
            w = 2 * math.pi * R / n * r.uniform(.93, 1.0)
            if course == 1 and i == 8:
                continue
            q = r.normal(0, 1, 3)
            st.append(block((math.cos(a) * R, math.sin(a) * R, z + q[0] * .006), (.27, w, h * r.uniform(.94, 1.03)), (q[1] * 1.5, q[2] * 1.5, math.degrees(a)), 300 + i + course * 40, vx=.0165, chips=12, mat=(m.stone, m.stone_dk, m.slate)[(i * 2 + course) % 3]))
        k.add(f'course{course}', st, 1150, voxel=.030)
    cap = []
    for i in range(9):                                                   # worn coping, two stones gone
        a = i / 9 * 6.283 + .35
        if i in (6,):
            continue
        w = 2 * math.pi * .80 / 9 * .97
        cap.append(block((math.cos(a) * .775, math.sin(a) * .775, .51 + r.normal(0, .006)), (.36, w, .11), (r.normal(0, 1.4), r.normal(0, 1.4), math.degrees(a)), 420 + i, vx=.0155, chips=14, mat=m.stone_lt))
    k.add('coping', cap, 1150, voxel=.026)
    core = S.lathe('core', [(.64, .0), (.64, .50), (.66, .50), (.66, .0)], 30, smooth_profile=False, mat=m.void)
    k.add('core', core, 130, texel=.3)
    ice = S.lathe('ice', [(.70, .36), (.60, .395), (.30, .405), (.001, .41)], 40, .01, 3, mat=m.ice)
    K.remesh(ice, .013)
    K.displace(ice, .018, 4, 3, 5, 'ridged')
    K.displace(ice, .02, 9, 2, 6, 'cells', mask=lambda p, n: np.exp(-(np.hypot(p[:, 0], p[:, 1]) / .28) ** 2))
    k.add('ice', ice, 260)
    # icicles and an ice tongue over the broken lip
    a = 8.5 / 12 * 6.283
    c, s = math.cos(a), math.sin(a)
    tg = [S.tube('t', [(c * .55, s * .55, .40), (c * .78, s * .78, .41), (c * .92, s * .92, .30), (c * .95, s * .95, .05), (c * 1.0, s * 1.0, -.03)], [(.17, .05), (.16, .06), (.13, .055), (.12, .05), (.17, .04)], seg=14, sub=20, up=(-s, c, 0))]
    for i in range(8):
        b = a + (i - 3.5) * .16
        tg.append(S.tube('ic', [(math.cos(b) * .915, math.sin(b) * .915, .50), (math.cos(b) * .93, math.sin(b) * .93, .50 - r.uniform(.12, .36))], [.024, .004], seg=7, sub=6))
    tg = K.fuse(tg, .010, 'tongue', 1, m.ice)
    K.displace(tg, .014, 14, 2, 4)
    k.add('tongue', tg, 330, sharp=None)
    # frame: two posts let into the kerb, a sway-backed beam, a windlass that will not turn
    fr = [beam((-.86, .02, .10), (-.80, .0, 2.62), (.16, .15), 5, dark=True, wear=2), beam((.86, -.02, .10), (.82, .02, 2.50), (.16, .15), 6, dark=True, wear=2, ends=(0, .12)), beam((-.95, 0, 2.62), (.95, .01, 2.50), (.17, .19), 7, dark=True, ends=(.06, .16), wear=2),
          beam((-.80, .0, 2.10), (-.38, .0, 2.52), (.09, .08), 8, dark=True), beam((.82, .0, 2.02), (.44, .0, 2.46), (.09, .08), 9, dark=True)]
    k.add('frame', fr, 900)
    k.add('straps', [hoop(.125, z, .06, .014, loc=(x, 0, 0), seg=4, start=45, wob=0, seed=i, mat=m.iron) for i, (x, z) in enumerate(((-.84, .80), (-.815, 2.30), (.85, .85), (.83, 2.22)))], 150)
    dr = S.tube('drum', [(-.74, 0, 1.28), (.76, 0, 1.25)], .062, seg=12, sub=20, mat=m.woodx)
    K.displace(dr, .012, 10, 3, 4, 'ridged', stretch=(.1, 1, 1))
    k.add('drum', dr, 130)
    k.add('crank', bar([(.76, 0, 1.25), (.96, 0, 1.25), (.955, -.02, .98), (1.0, -.02, .97)], .018, 5, square=True, sub=14), 80, sharp=None)
    ch = [S.chain('c1', [(.05, .02, 2.50), (.05, .02, 2.30)], .085, .016, ring=8, seg=5, mat=m.iron), S.chain('c2', [(.05, .07, 1.28), (.04, .02, .9), (.0, 0, .38)], .085, .016, ring=8, seg=5, mat=m.iron)]
    ch += [S.chain('c3', [(.05 + .055 * i + .02, .075 * math.cos(t), 1.265 + .085 * math.sin(t)) for i in range(3) for t in np.linspace(0, 6.28 * .9, 8)], .080, .015, ring=8, seg=5, mat=m.iron)]
    k.add('chain', ch, 900, texel=.5, sharp=None)
    bl = S.lathe('b', [(.04, 0), (.10, -.015), (.150, -.08), (.175, -.24), (.215, -.38), (.285, -.47), (.27, -.485), (.20, -.38), (.001, -.26)], 40, .006, 3, mat=m.bronze)
    K.remesh(bl, .0095)
    K.dent(bl, 9, (.03, .09), .14, 4)
    cl = [S.tube('cl', [(0, 0, -.24), (.02, 0, -.52)], [.014, .026], seg=8, mat=m.iron), S.ball('cb', (.02, 0, -.53), .045, seg=10, mat=m.iron)]
    k.add('bell', [S.place(o, (.05, .02, 2.24), (0, 6, 0)) for o in [bl] + cl], 620, texel=1.1)
    k.add('nails', [S.nail('n', (x, -.10, z), (0, 1, 0), .10, .03, seed=i, mat=m.iron) for i, (x, z) in enumerate(((-.81, 2.56), (-.76, 2.63), (.80, 2.50), (.84, 2.42)))], 110, sharp=None)
    fz = [S.tube('f', [(x, -.05, 2.53), (x + .01, -.05, 2.53 - L)], [.020, .003], seg=6, sub=5, mat=m.ice) for x, L in ((-.60, .22), (-.50, .13), (-.32, .30), (-.22, .17), (.28, .24), (.40, .15), (.62, .27), (.70, .12))]
    k.add('icicles', fz, 150, texel=.6, sharp=None)


@piece('cage_hanging', 'organic', 7, stretch=.2)
def cage_hanging(k):
    """Gibbet: the last of the choir, still holding the bars."""
    ir = []
    n = 10
    prof = lambda z: .33 + .045 * math.sin(max(0, z - .1) / 1.3 * math.pi)
    for i in range(n):
        a = i / n * 6.283
        c, s = math.cos(a), math.sin(a)
        if i == 7:                                                       # sprung bar
            ir.append(bar([(c * .33, s * .33, .10), (c * .40, s * .40, .40), (c * .44, s * .36, .72)], .0115, i, square=True, sub=12))
            continue
        ir.append(bar([(c * prof(.1), s * prof(.1), .09), (c * prof(.75), s * prof(.75), .75), (c * prof(1.35), s * prof(1.35), 1.35), (c * .22, s * .22, 1.58), (c * .03, s * .03, 1.70)], .0115, i, square=True, sub=18))
    for z, w in ((.10, .050), (.74, .042), (1.36, .050)):
        ir.append(hoop(prof(z) + .012, z, w, .012, seg=32, wob=.005, seed=int(z * 10)))
    k.add('bars', ir, 1500, sharp=42)
    fl = S.lathe('fl', [(.33, .06), (.345, .085), (.33, .11), (.001, .11)], 30, .004, 3, smooth_profile=False, mat=m.iron_dk)
    k.add('floor', rough(fl, .010, .003, 10, 2, 6), 170)
    k.add('top', [S.lathe('t', [(.05, 1.66), (.07, 1.70), (.045, 1.745), (.001, 1.75)], 14, mat=m.iron_dk), S.tube('ring', [(math.cos(a) * .06, 0, 1.81 + math.sin(a) * .068) for a in np.linspace(0, 6.283, 12, endpoint=False)], .0165, seg=7, sub=20, closed=True, mat=m.iron)], 210, sharp=None)
    k.add('spikes', [S.nail('n', (math.cos(a) * .37, math.sin(a) * .37, 1.36), (-math.cos(a), -math.sin(a), 0), .075, .022, seed=i, mat=m.iron) for i, a in enumerate(np.linspace(.3, 6.0, 7))], 200, sharp=None)
    # seated, knees up, head sunk against the bars, one arm through them
    b = rib_cage((.0, .10, .60), .115, 6, 5, up=(0, -1, .1), axis=(0, -.22, 1), L=.27, r=.0095)
    b += [S.tube('sp', [(0, .22, .16), (0, .25, .40), (0, .19, .66), (0, .10, .84)], [.034, .027, .026, .022], seg=8, sub=22), S.ball('pv', (0, .17, .18), (.13, .085, .075), seg=14), S.tube('cl', [(-.17, .13, .80), (0, .08, .81), (.17, .13, .80)], .013, seg=7)]
    b += long_bone((-.08, .10, .19), (-.12, -.16, .48), .019) + long_bone((-.12, -.17, .47), (-.13, -.05, .14), .016) + long_bone((.08, .10, .19), (.17, -.12, .42), .019) + long_bone((.17, -.13, .41), (.10, -.18, .13), .016)
    b += long_bone((.17, .13, .79), (.24, -.05, .60), .015) + long_bone((.24, -.06, .60), (.21, -.40, .69), .012) + long_bone((-.17, .13, .79), (-.23, .05, .53), .015) + long_bone((-.23, .05, .53), (-.10, -.12, .50), .012)
    bo = K.fuse(b, .0065, 'bones', 1, m.bone)
    k.add('bones', bo, 1000, sharp=None)
    k.add('hands', [S.hand('h', (.21, -.40, .69), (0, -.6, -.8), (0, -.5, .5), .16, curl=30, side=-1, thin=.45, seed=3, mat=m.bone)], 170, sharp=None)
    k.add('skull', S.skull('sk', (.03, -.02, .945), .22, yaw=16, pitch=-24, seed=4, mat=m.bone), 420, sharp=None, texel=1.2)
    rag = S.cloth('rag', [[(-.19, .10, .82), (-.06, .02, .83), (.08, .02, .82)], [(-.20, -.02, .58), (-.06, -.09, .56), (.05, -.06, .58)], [(-.22, -.14, .36), (-.07, -.19, .30), (.05, -.15, .37)]], res=(40, 46), folds=5, fold_amp=.014, torn=.45, rips=5, thick=.010, seed=3, mat=m.linen_dk)
    k.add('rag', rag, 240, sharp=None)
    k.add('strips', [S.cloth('st', [[(x - .04, y, z), (x, y - .01, z), (x + .04, y, z)], [(x - .035, y - .01, z - L * .5), (x, y - .02, z - L * .5), (x + .035, y, z - L * .5)], [(x - .02, y, z - L), (x + .005, y - .01, z - L), (x + .025, y, z - L)]], res=(14, 30), folds=2, fold_amp=.008, torn=.4, rips=2, thick=.009, seed=i, mat=m.linen_dk) for i, (x, y, z, L) in enumerate(((-.12, -.345, .74, .34), (.20, .30, .74, .25)))], 110, sharp=None)
