"""Props kit: wax, bone, bark, earth and clay."""
from props_lib import *  # noqa: F401, F403


def _pot(broken):
    prof = [(.10, 0), (.125, .012), (.12, .04), (.105, .06), (.17, .14), (.222, .27), (.228, .33), (.205, .41), (.13, .475), (.105, .50), (.103, .535)]
    if broken:                                                           # hollow: the wall comes back down inside
        prof = prof[:-1] + [(.108, .515), (.122, .53), (.108, .533), (.092, .50), (.115, .465), (.19, .40), (.212, .33), (.205, .27), (.15, .16), (.001, .14)]
    body = S.lathe('body', prof, 56, .006, 3, mat=m.clay)
    K.remesh(body, .0055 if broken else .006)
    K.displace(body, .004, 5, 3, 4, vector=True)
    for z, w in ((.20, .006), (.375, .007)):                                 # thumbed ridges
        S.deform(body, lambda p, n, z=z, w=w: p + n * (np.exp(-((p[:, 2] - z) / .011) ** 2) * w * (np.hypot(p[:, 0], p[:, 1]) > .1) * (np.einsum('ij,ij->i', n[:, :2], p[:, :2]) > 0) * (1 + .5 * np.sin(np.arctan2(p[:, 1], p[:, 0]) * 26)))[:, None])
    return body


def _smoked(o, seed):
    """Fire clouds, a band of dark slip on the shoulder and soot at the foot: no pot from this kiln is one colour."""
    def f(c, n):
        a = np.arctan2(c[:, 1], c[:, 0])
        w = noise.fbm(c, 5, 4, seed)
        band = (np.abs(c[:, 2] - .335 - .006 * np.sin(a * 5)) < .020) & (noise.fbm(c, 22, 3, seed + 2) < .22)
        return band | (w + noise.fbm(c, 40, 1, seed + 3) * .12 > .20) | (c[:, 2] < .055 + .03 * np.sin(a * 3 + seed))
    return paint(o, m.clay_dk, f)


@piece('urn', 'organic', 4)
def urn(k):
    body = _pot(False)
    K.chip(body, 14, (.012, .035), .4, 6)
    crack = [S.tube('cr', [(.23 * math.cos(a), .23 * math.sin(a), z) for a, z in zip(np.linspace(-2.0, -1.2, 6), (.42, .36, .37, .29, .27, .19))], .0055, seg=4, sub=30)]
    K.displace(crack[0], .012, 14, 2, 5, vector=True)
    K.boolean(body, crack)
    k.add('body', _smoked(body, 3), 620)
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


@piece('urn_b', 'organic', 4, stretch=.3)
def urn_b(k):
    """The same pot, opened by force: a third of the shoulder is gone, the ash has run out over the break."""
    body = _pot(True)
    r = S.rng(8)
    a = np.linspace(-2.5, -.45, 9)
    cut = [(math.cos(t) * .34, math.sin(t) * .34, z) for t, z in zip(a, .52 - .22 * np.sin(np.linspace(0, math.pi, 9)) ** .8 + r.uniform(-.035, .035, 9))]
    pts = np.array(cut + [(x * .02, y * .02, z) for x, y, z in cut] + [(x, y, .9) for x, y, z in cut] + [(x * .02, y * .02, .9) for x, y, z in cut])
    n = len(cut)
    f = []
    for i in range(n - 1):
        f += [(i, i + 1, n + i + 1, n + i), (2 * n + i + 1, 2 * n + i, 3 * n + i, 3 * n + i + 1), (i + 1, i, 2 * n + i, 2 * n + i + 1), (n + i, n + i + 1, 3 * n + i + 1, 3 * n + i)]
    f += [(0, n, 3 * n, 2 * n), (n - 1, 3 * n - 1, 4 * n - 1, 2 * n - 1)]
    K.boolean(body, S._fix(mg.util.new_obj('cut', pts, f)))
    K.remesh(body, .0055)
    K.chip(body, 26, (.010, .028), .4, 6)
    k.add('body', _smoked(body, 5), 480)
    ash = S.lathe('ash', [(.18, .20), (.17, .245), (.10, .30), (.001, .325)], 30, .02, 4, mat=m.ash)
    K.remesh(ash, .008)
    K.displace(ash, .018, 7, 3, 3, vector=True)
    heap = K.fuse([S.ball('h1', (.03, -.205, -.01), (.115, .050, .040)), S.ball('h2', (-.06, -.200, -.01), (.075, .045, .026)), S.ball('h3', (.10, -.19, -.01), (.06, .05, .022))], .007, 'heap', 1, m.ash)
    K.displace(heap, .012, 13, 3, 5, vector=True)
    k.add('ash', [ash, heap], 130, sharp=None)
    bits = [S.tube('kn', [(x, y, z), (x + a, y + b, z + c)], [.010, .008], seg=6, sub=4, mat=m.bone_lt) for x, y, z, a, b, c in ((.0, -.225, .034, .05, .008, .004), (-.08, -.215, .022, .02, .030, .0), (.10, -.215, .020, .03, -.012, .0), (.02, -.05, .318, .05, -.03, .012), (-.05, -.09, .300, -.04, -.02, .010))]
    k.add('bits', bits, 56, texel=.6, sharp=None)
    k.add('cord', S.rope('cord', [(math.cos(t) * .124, math.sin(t) * .124, .505) for t in np.linspace(-.35, 3.7, 14)] + [(-.15, -.10, .47), (-.21, -.11, .40), (-.235, -.10, .33)], .0095, mat=m.rope), 100, sharp=None)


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
    """Shrouded, roped and nailed down; one arm has worked itself free. Head at -X: under the linen a face, square shoulders, a crossed arm, knees and upright feet."""
    b = [S.ball('head', (-.755, 0, .118), (.112, .088, .104)), S.ball('chin', (-.675, 0, .125), (.050, .052, .062)), S.tube('nose', [(-.795, 0, .205), (-.755, 0, .236), (-.735, 0, .222)], [.020, .022, .022], seg=8), S.ball('brow', (-.805, 0, .196), (.026, .062, .024)),
         S.tube('neck', [(-.68, 0, .085), (-.55, 0, .10)], [.058, .085]),
         S.tube('sh', [(-.485, -.205, .110), (-.475, -.09, .150), (-.475, .09, .150), (-.485, .205, .110)], [.078, .098, .098, .078], seg=14, sub=20),
         S.ball('chest', (-.33, 0, .135), (.23, .195, .118)), S.ball('belly', (-.06, 0, .098), (.21, .150, .080)), S.ball('hip', (.10, 0, .112), (.14, .178, .098)),
         S.tube('l1', [(.10, .088, .108), (.42, .070, .150), (.72, .046, .070)], [.092, .070, .042]), S.tube('l2', [(.10, -.088, .104), (.41, -.066, .118), (.72, -.046, .068)], [.092, .068, .042]),
         S.tube('f1', [(.770, .046, .050), (.785, .046, .125), (.800, .044, .185)], [.052, .050, .042], seg=10), S.tube('f2', [(.770, -.042, .050), (.790, -.042, .120), (.815, -.050, .172)], [.052, .050, .042], seg=10), S.tube('web', [(.775, -.03, .10), (.79, .0, .125), (.775, .03, .11)], [.040, .036, .040], seg=8),
         S.tube('a2', [(-.47, -.235, .125), (-.27, -.245, .150), (-.17, -.10, .218), (-.215, .055, .252)], [.058, .054, .044, .046], seg=12, sub=22), S.ball('fist', (-.225, .075, .255), (.050, .046, .034)),
         S.tube('a1', [(-.47, .215, .115), (-.40, .285, .085)], [.066, .050], seg=12)]
    o = K.fuse(b, .0098, 'body', 1, m.shroud)
    K.boolean(o, [S.ball('e', (-.772, y, .226), (.024, .025, .022)) for y in (-.034, .034)] + [S.ball('mo', (-.688, 0, .206), (.018, .032, .020))])
    K.remesh(o, .0098)
    K.smooth(o, 4, .5)                                                    # the cloth bridges the hollows
    ties = np.array([-.605, -.10, .27, .655])
    p = co(o)
    # drawn in at every rope; from there the pleats run out along the body and die away
    near = np.exp(-((p[:, 0:1] - ties) / .032) ** 2).sum(1)
    pull = np.exp(-np.abs(p[:, 0:1] - ties) / .085).max(1)
    a = np.arctan2(p[:, 2] - .09, p[:, 1])
    q = np.column_stack([p[:, 0] * 3.2, np.cos(a) * .5, np.sin(a) * .5])
    pleat = np.sin(a * 15 + noise.fbm(q, 1.6, 2, 3) * 5) * .5 + np.sin(a * 23 + noise.fbm(q, 2.0, 2, 8) * 6) * .5
    head = np.clip((-.64 - p[:, 0]) / .06, 0, 1)
    drape = noise.fbm(np.column_stack([p[:, 0] * 2.2 + p[:, 1] * 2.5, p[:, 1] * 1.2 - p[:, 0] * .7, p[:, 2]]), 5.5, 3, 5, kind='ridged')
    seam_ = np.clip((p[:, 1] - (.10 * np.sin(p[:, 0] * 3.1 + .6) - .10)) / .012, 0, 1) * (p[:, 2] > .08)     # the free edge of the sheet winds down the body
    n = normals(o)
    set_co(o, p + n * (-near * .020 + pleat * (.0035 + .0125 * pull) * (1 - .75 * head) + drape * .016 * (1 - pull * .7) * (1 - head * .8) + seam_ * .0085 * (1 - head))[:, None])
    S.deform(o, lambda p, n: np.column_stack([p[:, 0], p[:, 1] * (1 + .14 * np.clip(1 - p[:, 2] / .05, 0, 1)), np.maximum(p[:, 2], -.005)]))
    body = o
    spots = ((-.690, 0, .21, .038), (-.40, -.03, .26, .075), (.42, .08, .22, .055), (-.02, .06, .18, .05))
    paint(o, m.shroud_st, lambda c, n: np.max([1 - np.hypot(c[:, 0] - x, c[:, 1] - y) / r for x, y, z, r in spots], 0) + noise.fbm(c, 16, 3, 9) * .75 > .12)
    k.add('shroud', o, 1880, sharp=None)
    ro = []

    def loop(x, wob, off, lo=-.30):
        pts = []
        for t in np.linspace(lo, math.pi - lo, 15):
            d = np.array([0, math.cos(t), math.sin(t)])
            c = np.array([x + wob * math.sin(2 * t + x * 9), 0, .075])
            h = hit(body, c + d * .6, -d, off)
            if h is not None:
                pts.append((h[0], h[1], max(.010, h[2])))
        return pts
    for i, x in enumerate(ties):
        ro.append(S.rope('r', loop(x - .016, .010, .009), .0135, mat=m.rope_dk))
        if i:
            ro.append(S.rope('r', loop(x + .017, -.014, .008), .0125, mat=m.rope_dk))
    ln = []
    for x in np.linspace(-.60, .65, 15):                                   # one cord down the front ties them together
        h = hit(body, (x, .035 * math.sin(x * 5 + 1), .8), (0, 0, -1), .009)
        ln.append(h)
    ro.append(S.rope('r', ln, .0115, mat=m.rope_dk))
    ro.append(S.rope('r', [(-.10, -.20, .10), (-.06, -.27, .02), (.05, -.33, .012), (.02, -.39, .012)], .0115, mat=m.rope_dk))
    k.add('rope', ro, 800, texel=.7, sharp=None)
    # torn hem trailing on the floor, stained dark
    k.add('hem', S.cloth('hem', [[(-.42, -.14, .06), (-.1, -.15, .07), (.25, -.14, .07), (.62, -.08, .05)], [(-.45, -.25, .018), (-.1, -.25, .022), (.25, -.24, .020), (.64, -.17, .018)], [(-.40, -.34, .010), (-.10, -.39, .012), (.30, -.34, .010), (.62, -.23, .010)]], res=(80, 34), folds=9, fold_amp=.014, torn=.35, rips=5, thick=.012, seed=6, mat=m.shroud_st), 300, sharp=None)
    arm = [S.tube('ar', [(-.43, .25, .095), (-.33, .37, .05), (-.13, .41, .035)], [.040, .034, .025], seg=10, sub=12, mat=m.skin), S.hand('hd', (-.12, .41, .035), (1, -.12, 0), (0, 0, -1), .185, curl=28, thin=.6, seed=4, mat=m.skin)]
    k.add('arm', arm, 400, sharp=None, texel=1.1)
    nl = [S.nail('n', hit(body, (x, y, .8), (0, 0, -1), .055), d, .20, .034, seed=i, mat=m.iron) for i, (x, y, d) in enumerate(((-.40, -.03, (.1, .1, -1)), (-.02, .06, (-.1, .0, -1)), (.42, .08, (.05, -.1, -1))))]
    k.add('nails', nl + [S.nail('n', (.52, -.24, .13), (-.3, .3, -1), .20, .034, seed=5, mat=m.iron)], 170, sharp=None)
    k.add('bell', [S.place(q, (.66, .115, .115), (0, 40, 70)) for q in _hung_bell((0, 0, 0), .55, 0, m.bronze_s)], 170, sharp=None)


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


def vertebrae(pts, r, n, seed=0):
    """A spine: beads with a spur on top."""
    q = S.spline(np.asarray(pts, float), n)
    rr = S.rng(seed)
    o = []
    for i, c in enumerate(q):
        k = r * (.8 + .4 * i / n) * rr.uniform(.9, 1.1)
        o.append(S.ball('v', c, (k * 1.0, k * 1.35, k), (0, 0, rr.uniform(-15, 15)), 8))
        o.append(S.tube('sp', [c, c + (rr.normal(0, k * .3), 0, k * 1.9)], [k * .5, k * .25], seg=6, sub=5))
    return o


def pelvis(c, s, rot):
    q = [S.ball('i1', (.062, 0, .03), (.050, .018, .062), (0, 28, 24), 12), S.ball('i2', (-.062, 0, .03), (.050, .018, .062), (0, -28, -24), 12), S.ball('sa', (0, .012, .0), (.034, .022, .045), (0, 0, 0), 10),
         S.tube('pb', [(.060, -.01, -.01), (.03, -.035, -.045), (0, -.040, -.05), (-.03, -.035, -.045), (-.060, -.01, -.01)], [.016, .012, .012, .012, .016], seg=7, sub=14)]
    return [S.place(o, c, rot, s) for o in q]


def strewn(spec, seed):
    """Loose bones on the floor. spec: (x, y, turn, length, radius, height of its middle)."""
    o = []
    r = S.rng(seed)
    for x, y, t, L, w, z in spec:
        v = np.array([math.cos(math.radians(t)), math.sin(math.radians(t)), r.normal(0, .04)]) * L / 2
        c = np.array([x, y, z])
        o += long_bone(c - v, c + v, w)
    return o


def knuckles(spots, seed, n):
    """Finger bones, teeth and splinters around the larger pieces."""
    r = S.rng(seed)
    o = []
    for i in range(n):
        x, y, R = spots[int(r.integers(len(spots)))]
        a, d, t, L = r.uniform(0, 6.28), R * math.sqrt(r.random()), r.uniform(0, 3.14), r.uniform(.028, .06)
        c = np.array([x + math.cos(a) * d, y + math.sin(a) * d, .010])
        v = np.array([math.cos(t), math.sin(t), 0]) * L / 2
        o.append(S.tube('kn', [c - v, c, c + v], [.0095, .0065, .0090], seg=5, sub=3))
    return o


@piece('bones_pile', 'organic', 5, stretch=.3)
def bones_pile(k):
    """One of the choir where he fell apart: the ribs still stand like a cage, the rest was dragged off to one side. Bare floor between the bones."""
    ax = unit((.93, .36, 0))
    c = np.array([-.20, .11, .115])
    rib = []
    q = S.rng(5)
    s = np.array([-ax[1], ax[0], 0])
    for i in range(6):
        t = i / 5
        R = .145 * (.72 + .50 * math.sin(math.pi * (.18 + .62 * t)))
        for sd in (-1, 1):
            if (i, sd) in ((4, 1), (1, -1)):                              # gone
                continue
            e = {(2, 1): 84, (3, -1): 70, (5, 1): 96}.get((i, sd), q.uniform(122, 152))
            a = np.radians(np.linspace(6, e, 8))
            lean = q.normal(0, .03)
            rib.append(S.tube('rib', [c + ax * (.42 * (t - .5) + .045 * j / 8 + lean * j / 7) + np.array([0, 0, -1]) * math.cos(x) * R * .80 + s * sd * math.sin(x) * R * 1.12 for j, x in enumerate(a)], [(.021, .012)] + [(.0195, .0105)] * 6 + [(.015, .009)], seg=8, sub=14, up=tuple(ax)))
    lb = rib + vertebrae([c - ax * .27 + (0, 0, -.085), c + (0, .0, -.092), c + ax * .30 + (0, 0, -.088)], .024, 9, 2)
    lb += pelvis(c + ax * .40 + (0, 0, -.045), 1.15, (-62, 8, 24))
    lb += strewn(((.40, -.06, 62, .42, .0225, .029), (.30, -.30, 18, .38, .0205, .025), (.43, -.33, 146, .32, .0185, .056), (-.02, -.38, -14, .28, .0165, .021), (.50, .40, -38, .33, .0190, .024), (-.44, -.22, 98, .26, .0160, .020), (-.38, .43, 8, .23, .0150, .019)), 4)
    lb += knuckles(((.36, -.22, .24), (-.26, -.30, .22), (.1, .40, .2)), 6, 13)
    k.add('long', K.fuse(lb, .0068, 'long', 1, m.bone_lt), 1430, sharp=None)
    sk = [S.skull('s', (-.055, -.20, .098), .222, yaw=28, pitch=-14, jaw=False, seed=1, mat=m.bone_lt), S.skull('s', (.575, -.115, .092), .205, yaw=-64, pitch=24, jaw=False, seed=2, mat=m.bone_lt)]
    k.add('skulls', sk, 560, sharp=None, texel=1.2)
    jaw = S.tube('j', [(.052, .03, .022), (.046, -.012, .014), (0, -.055, .013), (-.046, -.012, .014), (-.052, .03, .022)], [.011, .014, .016, .014, .011], seg=8, sub=16, mat=m.bone_lt)
    k.add('jaw', S.place(jaw, (.12, -.44, 0), (0, 0, 150), 1.05), 70, sharp=None)
    k.add('iron', [S.nail('n', (-.05, -.19, .245), (.05, -.1, -1), .15, .03, seed=1, mat=m.iron), S.nail('n', (-.52, .06, .022), (.4, .9, 0), .18, .026, seed=2, mat=m.iron), S.nail('n', (.20, .30, .022), (.9, .3, 0), .16, .026, seed=3, mat=m.iron)], 130, sharp=None)


@piece('bones_pile_b', 'organic', 5, stretch=.3)
def bones_pile_b(k):
    """A bundle from the charnel house that burst its cord: thigh bones fanned out, skulls rolled against each other at one end."""
    r = S.rng(31)
    lb = []
    for i in range(9):                                                   # still roughly side by side, more and more astray
        t = -34 + i * 8.5 + r.normal(0, 7) + (38 if i in (3, 7) else 0)
        y = -.26 + i * .062
        z = .024 + (.045 if i in (2, 4, 6) else 0) + (.03 if i in (3, 7) else 0)
        x = .16 + r.normal(0, .055)
        v = np.array([math.cos(math.radians(t)), math.sin(math.radians(t)), r.normal(0, .06)]) * r.uniform(.34, .43) / 2
        lb += long_bone(np.array([x, y, z]) - v, np.array([x, y, z]) + v, r.uniform(.0185, .022))
    lb += strewn(((-.44, .30, 70, .28, .0140, .018), (-.10, .42, -12, .25, .0130, .018), (.50, -.40, 24, .24, .0135, .018)), 8)
    lb += vertebrae([(-.52, -.36, .024), (-.40, -.42, .024), (-.24, -.40, .024)], .021, 7, 4)
    lb += knuckles(((-.36, .10, .2), (.44, .20, .16), (-.12, -.40, .2)), 9, 14)
    k.add('long', K.fuse(lb, .0068, 'long', 1, m.bone_lt), 1180, sharp=None)
    sk = [S.skull('s', p, z, yaw=y, pitch=q, jaw=j, seed=i, mat=m.bone_lt) for i, (p, z, y, q, j) in enumerate((((-.30, .02, .100), .222, -24, -8, False), ((-.27, -.21, .092), .208, 34, 20, False), ((-.215, -.075, .212), .200, -58, -4, True), ((-.52, .13, .088), .198, 100, 14, False)))]
    k.add('skulls', sk, 1010, sharp=None, texel=1.15)
    cord = S.rope('r', [(.13, -.33, .012), (.20, -.20, .085), (.17, -.02, .115), (.21, .14, .085), (.30, .28, .014), (.45, .30, .010), (.56, .24, .010)], .0105, mat=m.rope)
    k.add('cord', cord, 170, texel=.6, sharp=None)
    k.add('iron', [S.nail('n', (-.20, -.07, .325), (.1, .05, -1), .13, .028, seed=1, mat=m.iron), S.nail('n', (-.02, -.46, .02), (.9, .2, 0), .17, .026, seed=2, mat=m.iron)], 90, sharp=None)


@piece('roots', 'organic', 6, stretch=.35, tall=.36)
def roots(k):
    """Roots that broke through the floor beside a buried bell, crept over it and went down again. Low and flat; every thick end lies under the soil it pushed up."""
    r = S.rng(23)
    t, soil, low = [], [], []
    # (enters at x, y; leaves at x, y; thickness; sway): they rise from two torn seams and thin out to nothing
    runs = (((-1.02, -.34), (.46, -.62), .058, .10), ((-.98, -.16), (1.02, -.20), .066, -.13), ((-1.00, .10), (.60, .38), .050, .12), ((-.90, .34), (.20, .66), .040, -.09), ((-.92, .02), (1.12, .16), .042, .15), ((-.84, -.46), (.02, -.70), .034, .06),
            ((1.00, .46), (-.42, .56), .046, .10), ((.96, .32), (-.10, .20), .036, -.10))
    for i, ((x0, y0), (x1, y1), w, am) in enumerate(runs):
        ph = r.uniform(0, 6.28)
        n = 11
        d = unit((x1 - x0, y1 - y0))
        sd = np.array([-d[1], d[0]])
        pts, rad = [], []
        for j in range(n):
            f = j / (n - 1)
            sway = am * (math.sin(f * 7 + ph) - math.sin(ph) * (1 - f) - math.sin(7 + ph) * f) + .035 * math.sin(f * 17 + ph * 3)
            hump = max(0, math.sin(f * 10 + ph * 2)) ** 2 * .05
            # below ground at both ends, resting on the floor between them
            z = w * .55 + hump - .20 * (1 - min(1, f / .13)) ** 1.6 - .09 * max(0, (f - .84) / .16) ** 1.5
            pts.append((x0 + (x1 - x0) * f + sd[0] * sway, y0 + (y1 - y0) * f + sd[1] * sway, z))
            rad.append(w * (.72 + .38 * min(1, f / .13)) * (1 - f) ** .62 + .004)
        t.append(S.tube('r', pts, [(a * 1.12, a * .86) for a in rad], seg=9, sub=50))
        for q in range(3 if w > .045 else 2):                             # side roots, feeling along the joints
            j = int(r.integers(3, 8))
            a, s = np.array(pts[j]), r.choice((-1, 1))
            L = r.uniform(.24, .46)
            e = lambda u, v, z: a * (1, 1, 0) + (d[0] * L * u + sd[0] * s * L * v, d[1] * L * u + sd[1] * s * L * v, z)
            t.append(S.tube('s', [a, e(.30, .28, .030), e(.66, .40, .018), e(.86, .70, .010), e(1.10, .82, -.05)], [rad[j] * .60, rad[j] * .46, rad[j] * .32, rad[j] * .2, .003], seg=7, sub=20))
    for a in (.5, 2.5, 4.4):                                              # three have closed over the bell; they start flat on the floor, not in the air
        c, q = math.cos(a), math.sin(a)
        t.append(S.tube('g', [(c * .58, q * .50 - .02, -.05), (c * .42, q * .38 - .02, .045), (c * .285, q * .275 - .02, .15), (c * .16, q * .16 - .02, .315), (-c * .08 + q * .1, -q * .08 - c * .1 - .02, .325), (-c * .26 + q * .12, -q * .24 - c * .12, .17), (-c * .42 + q * .2, -q * .36 - c * .2, -.03)], [.020, .044, .038, .032, .026, .017, .004], seg=9, sub=34))
    o = K.fuse(t, .0120, 'roots', 1, m.root)
    K.displace(o, .013, 9, 3, 3, 'ridged')
    K.displace(o, .024, 2.4, 2, 5, vector=True)
    k.add('roots', o, 2200, sharp=None)
    from props_stone import apron, crumbs, lay, chunk
    # two torn seams in the floor: soil heaved up over the thick ends, slabs tipped by them
    apron(k, ((-1.00, -.34, .19, .085), (-.97, -.14, .22, .100), (-.96, .10, .20, .080), (-.88, .33, .17, .060), (-.80, -.47, .15, .045), (.98, .45, .20, .080), (.97, .30, .17, .060), (.10, -.02, .33, .020), (-.62, -.02, .20, .02)), 8, 520, rim=.010, step=.014, mat=m.earth, name='soil', fray=.42)
    crumbs(k, 20, ((-.94, -.05, .34), (.96, .36, .26), (.1, 0, .4)), 11, (.035, .10), ('earth', 'rub_dk', 'earth'), 'clods')
    k.add('slabs', [lay(chunk((.34, .28, .06), 77, 'slab', m.rub_dk, .0095), -1.02, .22, (4, -24, 20), .05), lay(chunk((.30, .24, .055), 81, 'slab', m.rub, .0095), 1.02, .56, (-20, 14, 60), .045), lay(chunk((.26, .22, .05), 87, 'slab', m.rub_dk, .0095), -.98, -.56, (18, -12, 100), .04)], 260, sharp=40)
    b = S.lathe('b', [(.04, .30), (.11, .285), (.155, .22), (.175, .10), (.215, .0), (.265, -.07), (.25, -.08), (.001, -.02)], 40, .006, 3, mat=m.bronze)
    K.remesh(b, .009)
    K.dent(b, 8, (.03, .08), .14, 4)
    k.add('bell', S.place(b, (.02, -.03, .035), (20, 13, 0)), 380, texel=1.1)
    k.add('skull', S.skull('s', (.60, -.40, .085), .20, yaw=30, pitch=-10, jaw=False, seed=3, mat=m.bone), 260, sharp=None)
    k.add('nails', [S.nail('n', p, d, .18, .032, seed=i, mat=m.iron) for i, (p, d) in enumerate((((-.42, -.24, .19), (.1, .2, -1)), ((-.55, .12, .17), (-.1, 0, -1)), ((.40, .24, .15), (.2, 0, -1))))], 110, sharp=None)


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
