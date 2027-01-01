"""Item icons of MOURNGATE: public/assets/ui/items/<base>.webp, 160 x 160 px, one light and one background for all.

BL = node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python
  $BL tools/blender/env/props_items.py -- greathelm coif     these icons (about eight per job)
  $BL tools/blender/env/props_items.py -- sheet              contact sheet of what is there: artifacts/art/props/items.png
  python3 tools/blender/env/props_items.py                   everything, eight per job

Items are modelled about one metre large, front towards -Y, so that the substances of the toolkit keep their scale.
"""
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
ICONS = ROOT / 'public/assets/ui/items'
NAMES = """greatsword flail_censer warhammer falchion staff_rime orb_umbral scythe_choir mace_nail
greathelm hood_votive crown_nails mask_wax sallet coif plate_penitent robe_mourner hauberk cuirass_bell mantle_frost rags_saint
ring_iron ring_signet ring_bone ring_ember ring_frost ring_nail amulet_bell amulet_tooth amulet_reliquary amulet_wax amulet_star amulet_key
ash_pile sigil_black gold_pile potion_flask health_globe key_crypt tome_skill chest_small""".split()

try:
    import bpy
except ImportError:                                                      # plain python: run the jobs
    bpy = None

if bpy:
    sys.path.insert(0, str(HERE))
    sys.path.insert(0, str(HERE.parent / 'characters'))
    from props_lib import *  # noqa: F401, F403
    from props_lib import _pack, _uv  # noqa: F401
    from props_stone import _prism  # noqa: F401
    from mg.materials import G

SIZE_PX, SS = 160, 3
ITEMS = {}


def item(yaw=24, pitch=14, roll=0, fill=.90, frame=None, glow=0.0):
    """frame = (x, z, half) crops to a window in model space instead of fitting the whole object. glow = bloom of emissive parts."""
    def reg(fn):
        ITEMS[fn.__name__] = dict(fn=fn, yaw=yaw, pitch=pitch, roll=roll, fill=fill, frame=frame, glow=glow)
        return fn
    return reg


# --- substances: brighter and cleaner than the props, because an icon is 60 px on screen -----------------------------------
class IconMats:
    N = dict(grime_amount=0)
    TABLE = dict(
        steel=('blackened_steel', dict(base='#767b7e', dark='#474b4f', light='#a0a3a2', edge='#ece6d6', edge_amount=.95, metal=.72, rough=.40, patina_amount=.14, streaks=.2)),
        steel_dk=('blackened_steel', dict(base='#4d5256', dark='#2c2f33', light='#6c7175', edge='#c6c0b1', edge_amount=.95, metal=.68, rough=.42, patina_amount=.12, streaks=.2)),
        iron=('rusted_iron', dict(base='#5b4c42', dark='#372e29', light='#7d6350', edge='#b7ad9d', edge_amount=.85, metal=.5, patina_amount=.35)),
        rust=('rusted_iron', dict(base='#74503a', dark='#3e2b22', light='#96684a', edge='#c0ab90', edge_amount=.85, metal=.45, patina_amount=.4, bump=.3)),
        bronze=('bronze', dict(base='#8c6d3b', dark='#523f22', light='#b18b4c', edge='#e8cb8a', edge_amount=.9, metal=.66, patina_amount=.42)),
        brass=('brass', dict(base='#a07c40', dark='#604825', light='#c39c55', edge='#f0d596', edge_amount=.9, metal=.66, patina_amount=.15)),
        gold=('brass', dict(base='#c79a42', dark='#7d5c26', light='#eac263', edge='#fbe3a4', edge_amount=.9, metal=.62, patina_amount=0, detail=2)),
        silver=('brass', dict(base='#8b9195', dark='#53595d', light='#b4b9bb', edge='#eef1ef', metal=.66, patina_amount=.1, patina='#3a4146')),
        leather=('leather', dict(base='#6a4630', dark='#3f2a1e', light='#8a6042', edge='#b68f68')),
        leather_dk=('leather', dict(base='#40302a', dark='#251c19', light='#5a443a', edge='#94775f')),
        linen=('linen', dict(base='#b3a78c', dark='#7d725c', light='#d8cdb2', edge='#e6dcc4', tint_amount=.35)),
        wool=('wool', dict(base='#46424b', dark='#2a272e', light='#5f5a63', edge='#8a838a', tint='#4a3b36')),
        frostwool=('wool', dict(base='#3f5866', dark='#263843', light='#587686', edge='#93adb6', tint='#2f414c')),
        ox=('wool', dict(base='#762c26', dark='#451a18', light='#963c32', edge='#b9705a', tint='#4a2420')),
        fur=('linen', dict(base='#99968c', dark='#5b5953', light='#c9c6ba', edge='#e4e2d8', tint='#6b655a', pattern=None, bump=.5)),
        thread=('linen', dict(base='#b08f55', dark='#745c35', light='#d2b171', edge='#ead3a0', tint='#6b5533')),
        rope=('linen', dict(base='#927e5e', dark='#5b4d39', light='#b8a37c', detail=2)),
        wax=('wax', dict(base='#cdbd92', light='#e9dcb8', dark='#97835b')),
        wax_red=('wax', dict(base='#93291f', dark='#571713', light='#b8402f', tint='#6a1d18', edge='#e07f63', dirt='#2a0c0a', rough=.32)),
        wax_blk=('wax', dict(base='#2e2a2c', dark='#19171a', light='#48424a', tint='#30242a', edge='#8d8590', edge_amount=.8, dirt='#0b090b', rough=.3)),
        bone=('bone', dict(base='#a59b7c', dark='#6b6148', light='#cdc3a2', edge='#eae1c4')),
        ash=('bone', dict(base='#4d4944', dark='#292624', light='#716c65', tint='#3d3630', edge='#908a80', edge_amount=.35, dirt='#171412', pattern=None, rough=.95)),
        paper=('linen', dict(base='#c0b190', dark='#93866a', light='#dccfae', edge='#7d6a4a', edge_amount=.5, pattern=None)),
        coal=('rusted_iron', dict(base='#242120', dark='#131211', light='#37322f', tint='#3c332c', patina=None, metal=0, edge='#6b6259', edge_metal=0)),
        blood=('wax', dict(base='#4d0f0d', dark='#2c0908', light='#6b1713', tint='#2c0908', edge='#93342a', dirt='#160504', rough=.3)),
        void=('stone_crypt', dict(base='#0b0a0a', dark='#050505', light='#131211', edge='#131211', edge_amount=0, tint_amount=0, bump=0)),
        ice=('stone_wet', dict(base='#7fa9b8', dark='#416877', light='#c4e0e8', rough=.12, rough_var=.1, edge='#f4feff', edge_amount=.95, tint='#4f8296', tint_amount=.5, dirt='#1f4250', pattern=None, streaks=.2, bump=.12, emit='#6fb4c9', emit_strength=.10)),
    )

    def __init__(self):
        self.c = {}

    def __getattr__(self, k):
        c = self.__dict__['c']
        if k not in c:
            if k in ('wood', 'woodx'):
                c[k] = along(M.wood(k, base='#5a4434', dark='#33261d', light='#7d614a', edge='#b0906e', edge_amount=.7, **self.N), 'z' if k == 'wood' else 'x')
            elif k == 'glow_wax':
                c[k] = M.smart(k, 'wax', base='#eccb8a', light='#f7e2b2', dark='#b9874c', **self.N, emit='#ff9a3c', emit_strength=.9)
            elif k == 'ember':
                c[k] = M.ember(k, '#ff5a18', 1.5, **self.N)
            elif k == 'flame':
                c[k] = M.ember(k, '#ffc065', 7.0, **self.N)
            else:
                p, o = self.TABLE[k]
                c[k] = M.smart(k, p, **{**self.N, **o})
        return c[k]


t = IconMats() if bpy else None


def glass(name, deep, mid, hot, power=1.2, rough=.06, scale=2.6, seed=0.0, core=.35):
    """Coloured liquid seen through a polished skin: brightest where the eye looks straight in, slow clouds, dark rim."""
    mt = bpy.data.materials.new(name)
    tr = mt.node_tree
    tr.nodes.clear()
    g = G(tr)
    P = g.node('ShaderNodeVectorMath', [g.attr('mg_pos', 1), (seed, seed * .7, 0)], operation='ADD')
    n = g.noise(P, scale, 5, .62, 1.4)
    f = g.node('ShaderNodeLayerWeight', {'Blend': .35}, out=1)
    inner = g.mul(g.step(f, .95, .10), g.step(n, .30, .70, .25, 1.0))
    c = g.mix(g.step(inner, .05, .55), deep, mid)
    c = g.mix(g.step(inner, core, 1.0), c, hot)
    b = tr.nodes.new('ShaderNodeBsdfPrincipled')
    g.put(b.inputs['Base Color'], g.mix(.7, c, '#000000'))
    g.put(b.inputs['Roughness'], rough)
    g.put(b.inputs['Emission Color'], c)
    g.put(b.inputs['Emission Strength'], g.mul(g.add(inner, .06), power))
    o = tr.nodes.new('ShaderNodeOutputMaterial')
    tr.links.new(b.outputs[0], o.inputs[0])
    return mt


# --- shapes ----------------------------------------------------------------------------------------------------------
def loft(secs, vx=None, mat=None, seg=88, thick=0.0, name='loft', caps=True):
    """Closed form through rows (z, rx, ry_front, ry_back, cy, p, front_drop). p = 2 round, 3 boxy."""
    q = np.array([list(s) + [0, 2.2, 0][len(s) - 4:] for s in secs], float)
    q = S.spline(q, max(24, len(q) * 7))
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    c, s = np.cos(a), np.sin(a)
    rings = []
    for z, rx, rf, rb, cy, p, dz in q:
        e = 2 / max(p, 1.2)
        rings.append(np.stack([rx * np.sign(c) * np.abs(c) ** e, cy + np.where(s < 0, rf, rb) * np.sign(s) * np.abs(s) ** e, z + dz * np.clip(-s, 0, 1) ** 1.5], 1))
    v, f = S._skin(rings, False, caps and not thick)
    o = S._fix(mg.util.new_obj(name, v, f, mat))
    if thick:
        S.solidify(o, thick, -1)
    if vx:
        K.remesh(o, vx)
    return o


def oring(rx, ry, z, w, h, mat=None, loc=(0, 0, 0), rot=(0, 0, 0), n=72, sq=True, drop=0.0):
    """Elliptic band: w = radial thickness, h = height."""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    pts = np.stack([np.cos(a) * rx, np.sin(a) * ry, z + drop * np.clip(-np.sin(a), 0, 1) ** 1.5], 1)
    sec = np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) if sq else np.array([(math.cos(b) * .5, math.sin(b) * .5) for b in np.linspace(0, 6.283, 12, endpoint=False)])
    o = S.tube('ring', pts, np.tile([1.0, 1.0], (n, 1)), sub=n, up=(0, 0, 1), closed=True, section=sec * (w, h), mat=mat)
    return S.place(o, loc, rot)


def ham(o, vx=.012, amp=.004, scale=7, seed=0, dents=0, chips=0, size=(.03, .09)):
    """Hammered metal."""
    K.remesh(o, vx)
    K.smooth(o, 1)
    K.displace(o, amp, scale, 3, seed)
    if dents:
        K.dent(o, dents, size, .16, seed + 1)
    if chips:
        K.chip(o, chips, (.015, .05), .4, seed + 2)
    return o


def mail(o, h=.045, amp=.011, mask=None):
    """Rows of rings, projected from the front."""
    def f(p, n):
        row = np.floor(p[:, 2] / (h * .78))
        side = np.abs(n[:, 0]) > .75
        x = np.where(side, p[:, 1], p[:, 0])
        u = np.mod(x / h + (row % 2) * .5, 1) - .5
        v = np.mod(p[:, 2] / (h * .78), 1) - .5
        d = np.hypot(u, v * .85)
        k = np.exp(-((d - .34) / .13) ** 2) - .5 * np.exp(-(d / .16) ** 2)
        if mask is not None:
            k = k * mask(p, n)
        return p + n * (k * amp)[:, None]
    return S.deform(o, f)


def bell(r=.3, h=.6, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, seed=3, thick=0.0, seg=56, lines=True, vx=None, crown=True):
    """Bell of mouth radius r and height h, mouth at z = 0."""
    pr = [(.10, 1.0), (.30, .985), (.46, .92), (.52, .80), (.55, .55), (.62, .32), (.78, .13), (.97, .02), (1.0, 0)]
    o = S.lathe('bell', [(a * r, b * h) for a, b in pr] + ([] if thick else [(.90 * r, -.0), (.8 * r, .05 * h), (.001, .10 * h)]), seg, r * .02, seed, thick=thick, mat=mat or t.bronze)
    K.remesh(o, vx or r / 32)
    if lines:
        for z, w in ((.10, .02), (.17, .014), (.70, .014), (.76, .014)):
            S.deform(o, lambda p, n, z=z, w=w: p + n * (np.exp(-((p[:, 2] / h - z) / w) ** 2) * r * .045)[:, None])
    out = [o]
    if crown:
        out.append(S.tube('lug', [(-r * .16, 0, h * .98), (-r * .13, 0, h * 1.13), (0, 0, h * 1.19), (r * .13, 0, h * 1.13), (r * .16, 0, h * .98)], r * .07, seg=8, mat=mat or t.bronze))
    return [S.place(q, loc, rot) for q in out]


def necklace(z, spread=.62, mat=None, link=.075, wire=.0135, top=.95, y=.05):
    """Chain from the upper corners of the picture to the pendant at height z."""
    mat = mat or t.brass
    out = []
    for s in (-1, 1):
        out.append(S.chain('ch', [(s * spread, y, top), (s * spread * .70, y, z + (top - z) * .55), (s * spread * .30, y * .5, z + (top - z) * .14), (s * .03, 0, z)], link, wire, seg=7, ring=12, seed=5 + s, mat=mat))
    out.append(S.tube('bail', [(math.cos(a) * .062, 0, z - .015 + math.sin(a) * .062) for a in np.linspace(0, 6.283, 14, endpoint=False)], .017, seg=9, sub=24, closed=True, mat=mat))
    return out


def wax_blob(pts, vx=.011, seed=0, mat=None, drips=None, dl=(.08, .25), dr=(.014, .026)):
    """pts: (x, y, z, rx, ry, rz)."""
    q = [S.ball('w', p[:3], p[3:6], seg=18) for p in pts]
    if drips is not None:
        q.append(S.wax_drips('d', drips, dl, dr, seed))
    o = K.fuse(q, vx, 'wax', 1)
    K.displace(o, vx * .6, 7, 3, seed)
    set_mat(o, mat or t.wax)
    return o


def candle_lit(loc, r, h, seed):
    c = S.candle('c', loc, r, h, 6, seed)
    K.remesh(c, r / 5)
    set_mat(c, t.wax)
    top = np.asarray(loc, float) + (0, 0, h)
    fl = S.tube('fl', [top + (0, 0, r * .1), top + (0, 0, r * 1.0), top + (r * .12, 0, r * 2.4), top + (r * .05, 0, r * 3.8)], [r * .28, r * .55, r * .38, r * .04], seg=12, sub=16, mat=t.flame)
    return [c, S.ball('rim', top - (0, 0, r * .1), (r * .85, r * .85, r * .35), seg=14, mat=t.glow_wax), fl]


def limb_cloth(pts, radii, folds=.018, seed=0, mat=None, vx=.012, sq=1.0):
    o = S.tube('sl', pts, radii, seg=22, sub=34, mat=mat)
    K.remesh(o, vx)
    K.displace(o, folds, 5, 3, seed, 'ridged', stretch=(1, 1, .35))
    K.displace(o, folds * .7, 3, 2, seed + 3, vector=True)
    return o


# --- weapons ---------------------------------------------------------------------------------------------------------
def hero_weapon(name, wide, blade_=None, short=None):
    """The same model as in the hero's hand, fattened: thin blades vanish at icon size."""
    import penitent_weapons as PW
    P, mt = mg.Parts(), PW.mats()
    if blade_:
        _bl = PW.blade                                                   # its battle notches turn into saw teeth at this size
        PW.blade = lambda *a, **k: _bl(*a, **{**k, 'notches': blade_, 'depth': (.003, .007)})
    try:
        PW.KIT[name](P, mt)
    finally:
        if blade_:
            PW.blade = _bl
    out = [p['high'] for p in P]
    for o in out:
        S.place(o, (0, 0, 0), (0, 0, 0), wide)
        if short:                                                        # (z, k): the haft below z is k times as long, so that the head fills the picture
            q = co(o)
            q[:, 2] = np.where(q[:, 2] < short[0], short[0] + (q[:, 2] - short[0]) * short[1], q[:, 2])
            set_co(o, q)
    return out


@item(yaw=-14, pitch=4, roll=42, fill=.97)
def greatsword():
    return hero_weapon('greatsword', (1.75, 1.7, 1), (2, 3))


@item(yaw=20, pitch=8, roll=34, fill=.94, glow=.7)
def flail_censer():
    return hero_weapon('flail_censer', (1.35, 1.35, 1), short=(.36, .42))


@item(yaw=-24, pitch=10, roll=36, fill=.95)
def warhammer():
    return hero_weapon('warhammer', (1.45, 1.45, 1), short=(.60, .38))


@item(yaw=-10, pitch=4, roll=40, fill=.97)
def falchion():
    return hero_weapon('falchion', (1.5, 1.5, 1), (1, 5))


@item(yaw=20, pitch=8, roll=34, fill=.96, glow=.5)
def staff_rime():
    sh = S.tube('sh', [(0, 0, -.58), (.015, 0, -.2), (-.012, .01, .15), (0, 0, .50)], [.044, .050, .048, .056], seg=16, sub=60, mat=t.bone)
    K.remesh(sh, .010)
    K.displace(sh, .010, 7, 3, 3, 'ridged', stretch=(1, 1, .15))
    out = [sh]
    for z in (-.52, -.08, .16, .44):
        out.append(oring(.060, .060, z, .022, .045, t.steel_dk, n=28))
    out.append(S.rope('rp', [(math.cos(a) * .054, math.sin(a) * .054, -.46 + a * .0080) for a in np.linspace(0, 44, 160)], .012, 2, mat=t.leather))
    cr = [([(0, 0, .44), (.0, 0, .66), (.02, 0, .98)], (.12, .10, .004)), ([(.05, -.02, .46), (.15, -.03, .62), (.25, -.05, .80)], (.075, .06, .004)), ([(-.05, 0, .46), (-.15, 0, .60), (-.24, -.01, .74)], (.07, .055, .004)),
          ([(.0, -.06, .46), (.03, -.13, .56), (.05, -.2, .68)], (.055, .045, .004)), ([(-.02, .06, .46), (-.08, .13, .6), (-.10, .18, .76)], (.06, .05, .004))]
    hexa = np.array([(math.cos(a), math.sin(a)) for a in np.arange(6) * math.pi / 3 + .3])
    ice = [S.tube('i', p, r, sub=9, section=hexa, twist=14, mat=t.ice) for p, r in cr]
    for i, o in enumerate(ice):
        K.remesh(o, .010)
        K.chip(o, 6, (.03, .07), .5, i)
    out += ice
    for i in range(4):                                                   # iron claws that hold the ice
        a = i * math.pi / 2 + .5
        d = np.array([math.cos(a), math.sin(a), 0])
        out.append(bar([d * .04 + (0, 0, .40), d * .13 + (0, 0, .50), d * .135 + (0, 0, .62), d * .09 + (0, 0, .73)], [.022, .024, .018, .004], i, square=True, sub=16, mat=t.steel_dk))
    out.append(S.chain('ch', [(.055, -.02, .30), (.12, -.03, .24), (.165, -.03, .16)], .05, .009, seg=6, ring=10, mat=t.steel_dk))
    out += bell(.095, .15, (.17, -.03, -.015), (0, 0, 0), t.bronze, vx=.0055, lines=True)
    return out


@item(yaw=20, pitch=12, fill=.90, glow=.9)
def orb_umbral():
    orb = S.ball('orb', (0, 0, .10), .37, seg=64, mat=glass('umbra', '#0c0618', '#43247e', '#b48cf0', 1.05, scale=2.0, seed=2.3, core=.6))
    out = [orb]
    for i in range(5):                                                   # five great nails, bent into claws
        a = i / 5 * 2 * math.pi - 1.05
        d = np.array([math.cos(a), math.sin(a), 0])
        out.append(bar([d * .10 + (0, 0, -.38), d * .33 + (0, 0, -.30), d * .455 + (0, 0, -.05), d * .43 + (0, 0, .24), d * .27 + (0, 0, .45)], [.050, .050, .042, .030, .004], i, square=True, twist=15, sub=30, mat=t.steel_dk))
        out.append(S.ball('kn', d * .33 + (0, 0, -.31), .055, seg=12, mat=t.steel_dk))
    ft = S.lathe('ft', [(.24, -.72), (.235, -.68), (.13, -.62), (.075, -.54), (.10, -.47), (.15, -.40), (.12, -.34), (.001, -.33)], 40, .006, 4, mat=t.bronze)
    out.append(ham(ft, .010, .004, 8, 3, 6))
    out.append(oring(.415, .415, -.02, .030, .050, t.steel_dk, rot=(0, 0, 0)))
    return out


@item(yaw=-10, pitch=6, roll=16, fill=.96)
def scythe_choir():
    sh = S.tube('sh', [(.20, 0, -.66), (.10, 0, -.35), (.05, 0, .0), (.10, 0, .42), (.20, 0, .74)], [.044, .050, .050, .050, .054], seg=16, sub=70, mat=t.wood)
    K.remesh(sh, .010)
    K.displace(sh, .007, 9, 3, 3, 'ridged', stretch=(1, 1, .15))
    out = [sh, bar([(.06, 0, .02), (-.04, -.02, .035), (-.17, -.03, .02)], [.030, .032, .034], 3, mat=t.wood)]
    # blade: outline swept from the head of the shaft to the left
    n = 40
    f = np.linspace(0, 1, n)
    top = S.spline([(.28, .82), (.0, .94), (-.38, .86), (-.72, .52), (-.90, -.04)], n)
    bot = S.spline([(.26, .60), (.0, .725), (-.31, .665), (-.61, .38), (-.895, -.045)], n)
    rings = []
    for i in range(n):
        a, b = top[i], bot[i]
        th = .032 * (1 - f[i] ** 2) + .004
        rings.append([(a[0], -th, a[1]), (a[0], th, a[1]), ((a[0] * .4 + b[0] * .6), th * .8, (a[1] * .4 + b[1] * .6)), (b[0], .001, b[1]), (b[0], -.001, b[1]), ((a[0] * .4 + b[0] * .6), -th * .8, (a[1] * .4 + b[1] * .6))])
    v, fc = S._skin([np.array(r) for r in rings], False, True)
    bl = S._fix(mg.util.new_obj('blade', v, fc, t.steel))
    K.remesh(bl, .0085)
    K.displace(bl, .004, 6, 3, 4)
    K.chip(bl, 16, (.02, .05), .5, 6, mask=lambda p, n: (p[:, 2] < .62) * 1.0)
    out.append(bl)
    out.append(ham(S.box('sock', (.20, 0, .70), (.17, .11, .26), (0, 14, 0), mat=t.steel_dk), .010, .004, 9, 5, 5))
    out += [S.nail('n', (.20 + dx, -.075, .70 + dz), (0, 1, 0), .06, .030, seed=i, mat=t.bronze) for i, (dx, dz) in enumerate(((-.02, .07), (.025, -.06)))]
    for i, (x, z, l) in enumerate(((-.12, .71, .10), (-.32, .65, .15), (-.52, .47, .10))):   # a choir of small bells on the blade
        out.append(S.chain('c', [(x, 0, z + .02), (x, -.01, z - l)], .045, .008, seg=6, ring=10, seed=i, mat=t.bronze))
        out += bell(.062 + .012 * (i == 1), .10 + .02 * (i == 1), (x, -.01, z - l - .11 - .02 * (i == 1)), (0, (-6, 4, 9)[i], 0), t.bronze, vx=.0045, lines=False)
    for z, r in ((-.62, .066), (.34, .066), (.02, .064)):
        x = float(np.interp(z, (-.66, -.35, 0, .42, .74), (.20, .10, .05, .10, .20)))
        out.append(oring(r, r, 0, .022, .05, t.steel_dk, (x, 0, z), n=28))
    out.append(S.rope('rp', [(np.interp(z, (-.66, -.35, 0, .42), (.20, .10, .05, .10)) + math.cos(a) * .054, math.sin(a) * .054, z) for a, z in zip(np.linspace(0, 40, 150), np.linspace(-.50, -.24, 150))], .011, 2, mat=t.linen))
    return out


@item(yaw=20, pitch=8, roll=38, fill=.95)
def mace_nail():
    sh = S.tube('sh', [(0, 0, -.52), (.012, 0, -.1), (0, 0, .30)], [.050, .052, .060], seg=16, sub=50, mat=t.wood)
    K.remesh(sh, .010)
    K.displace(sh, .008, 9, 3, 3, 'ridged', stretch=(1, 1, .15))
    hd = K.fuse([S.ball('h', (0, 0, .46), (.185, .185, .215), seg=36), S.tube('c', [(0, 0, .20), (0, 0, .34)], [.075, .11]), S.tube('c2', [(0, 0, .62), (0, 0, .72)], [.09, .05])], .011, 'head', 1, t.steel_dk)
    K.dent(hd, 16, (.05, .10), .16, 4)
    out = [sh, hd]
    r = S.rng(5)
    for i in range(24):
        z = 1 - 2 * (i + .5) / 24
        if z < -.72:
            continue
        a = i * 2.399 + .4
        d = unit(np.array([math.cos(a) * math.sqrt(1 - z * z), math.sin(a) * math.sqrt(1 - z * z), z * 1.05]))
        c = np.array([0, 0, .46]) + d * (.17, .17, .20)
        d2 = unit(d + r.normal(0, .10, 3))
        L = r.uniform(.19, .27)
        out.append(S.tube('nl', [c, c + d2 * L * .5, c + d2 * L], [.027, .022, .002], sub=8, section=np.array([(1, 1), (-1, 1), (-1, -1), (1, -1)]) * .8, twist=20, mat=t.steel if i % 3 else t.iron))
        out.append(S.ball('b', c, .036, seg=10, mat=t.steel_dk))
    out += [oring(.068, .068, z, .024, .05, t.steel_dk, n=28) for z in (-.49, -.04, .20)]
    out.append(S.rope('rp', [(math.cos(a) * .056, math.sin(a) * .056, z) for a, z in zip(np.linspace(0, 70, 330), np.linspace(-.44, -.09, 330))], .0125, 2, mat=t.leather))
    out.append(S.nail('pm', (0, 0, -.56), (0, 0, 1), .10, .075, seed=3, mat=t.iron))
    return out


# --- helms -----------------------------------------------------------------------------------------------------------
@item(yaw=28, pitch=12, fill=.88)
def greathelm():
    drop = -.13
    b = loft([(-.56, .375, .44, .40, 0, 2.3, drop), (-.35, .375, .435, .40, 0, 2.3, drop * .5), (0, .36, .42, .395, 0, 2.3, 0), (.30, .355, .40, .39, 0, 2.3, 0), (.42, .345, .385, .38, 0, 2.3, 0), (.455, .315, .355, .35, 0, 2.3, 0), (.462, .001, .001, .001, 0, 2.2, 0)], .012, t.steel_dk)
    cut = [S.box('s', (s * .175, -.40, .105), (.24, .30, .046), (0, s * 3, s * 16)) for s in (-1, 1)]
    cut += [S.ball('h', (s * x, -.42, z), (.017, .12, .022), seg=10) for s in (-1, 1) for x, z in ((.09, -.14), (.155, -.17), (.09, -.23), (.155, -.26), (.09, -.32), (.155, -.35), (.22, -.21), (.22, -.30))]
    K.boolean(b, cut)
    K.dent(b, 14, (.06, .13), .10, 4)
    K.displace(b, .004, 6, 3, 2)
    out = [b]
    for z, h, dr in ((.185, .085, 0), (.022, .055, 0)):                  # riveted band above and below the eyes
        out.append(ham(oring(.368, .418, z, .034, h, t.bronze, drop=dr), .009, .003, 9, int(z * 50)))
    out.append(ham(oring(.385, .442, -.53, .036, .06, t.bronze, drop=drop), .009, .003, 9, 4))
    v = S.tube('v', [(0, -.440, -.60), (0, -.437, -.3), (0, -.425, 0), (0, -.410, .30), (0, -.385, .43), (0, -.28, .478), (0, 0, .482)], np.tile([1., 1.], (7, 1)), sub=50, up=(1, 0, 0), section=np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (.030, .085), mat=t.bronze)
    out.append(ham(v, .009, .003, 9, 5))
    for i in range(18):
        a = i / 18 * 2 * math.pi + .17
        out.append(S.ball('r', (math.cos(a) * .392, math.sin(a) * .444, .185), (.022, .022, .022), seg=10, mat=t.steel))
    for z in (-.44, -.18, .30):
        out.append(S.ball('r', (0, -.46 + .035 * max(0, z), z - .04 * (z < -.4)), (.024, .022, .024), seg=10, mat=t.steel))
    return out


@item(yaw=22, pitch=12, fill=.90, glow=.8)
def hood_votive():
    o = [S.ball('h', (0, .06, .12), (.33, .37, .40), (-14, 0, 0), 40), S.tube('pk', [(0, .10, .40), (0, .30, .46), (.02, .46, .26)], [.20, .15, .05]), S.tube('cw', [(0, .02, -.12), (0, .05, -.52)], [(.34, .34), (.55, .40)], seg=36, sub=20),
         S.tube('br', [(-.27, -.13, -.24), (-.25, -.27, .08), (-.13, -.33, .34), (0, -.345, .42), (.13, -.33, .34), (.25, -.27, .08), (.27, -.13, -.24)], .062, seg=14, sub=50)]
    o = K.fuse(o, .013, 'hood', 1, t.ox)
    K.boolean(o, [S.ball('f', (0, -.36, .04), (.20, .34, .30), (6, 0, 0)), S.ball('f2', (0, -.12, .02), (.21, .20, .26)), S.box('bt', (0, 0, -1.02), (3, 3, 1.0))])
    K.remesh(o, .012)
    K.displace(o, .034, 3.4, 3, 5, 'ridged', stretch=(1, 1, .32), mask=lambda p, n: np.clip(-p[:, 2] * 1.8 + .45, .25, 1))
    K.displace(o, .02, 2.4, 2, 6, vector=True)
    out = [o, S.ball('dark', (0, -.05, .0), (.225, .19, .28), seg=24, mat=t.void)]
    hem = []
    for i, x in enumerate(np.linspace(-.23, .23, 7)):
        hem.append(S.ball('st', (x, -.335 + abs(x) * .42, .40 - 5.2 * x * x), (.022, .02, .022), seg=8, mat=t.thread))
    out += hem
    for i, (x, y, z, r, h) in enumerate(((0, -.20, .44, .055, .22), (-.155, -.19, .37, .047, .13), (.16, -.19, .365, .050, .10), (.07, .03, .49, .045, .12))):
        out += candle_lit((x, y, z), r, h, i + 3)
    out.append(wax_blob([(0, -.22, .45, .13, .09, .05), (-.15, -.20, .385, .09, .08, .05), (.16, -.20, .375, .10, .08, .05), (.06, .02, .50, .11, .10, .04)], .010, 3, drips=[(-.18, -.30, .32), (-.10, -.35, .37), (-.02, -.40, .42), (.06, -.38, .39), (.15, -.33, .33), (.21, -.27, .29)], dl=(.08, .26), dr=(.016, .026)))
    return out


@item(yaw=16, pitch=24, fill=.92)
def crown_nails():
    band_ = [ham(oring(.44, .44, z, .040, h, t.steel_dk, n=90), .010, .006, 5, i, 8) for i, (z, h) in enumerate(((-.20, .10), (-.05, .07)))]
    out = list(band_)
    n = 13
    r = S.rng(4)
    for i in range(n):
        a = i / n * 2 * math.pi - math.pi / 2
        d = np.array([math.cos(a), math.sin(a), 0])
        front = .5 - .5 * math.sin(a)
        h = .22 + .34 * front ** 1.4 + (.07 if i % 2 == 0 else -.05) + r.normal(0, .015)
        lean = d * (.10 + r.normal(0, .02))
        base = d * .475
        out.append(S.tube('nl', [base + (0, 0, -.30), base + (0, 0, .0), base + lean + (0, 0, h)], [.034, .033, .003], sub=14, section=np.array([(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)]), twist=18 * (-1) ** i, mat=t.steel if i % 3 else t.rust))
        out.append(S.tube('hd', [base + (0, 0, -.36), base + (0, 0, -.33), base + (0, 0, -.29)], [.040, .066, .040], sub=5, section=np.array([(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)]), twist=20 * i, mat=t.iron))
    wr = [(math.cos(a) * (.475 + .018 * math.sin(a * 13)), math.sin(a) * (.475 + .018 * math.sin(a * 13)), -.125 + .02 * math.sin(a * 5)) for a in np.linspace(0, 6.283, 90)]
    out.append(S.rope('wr', wr, .016, 2, pitch=5, mat=t.rust))
    out.append(wax_blob([(-.06, -.50, -.03, .10, .05, .05), (.05, -.50, -.06, .08, .05, .05)], .010, 4, t.blood, drips=[(-.12, -.53, -.03), (-.03, -.545, -.04), (.06, -.54, -.05), (.12, -.525, -.08)], dl=(.14, .34), dr=(.014, .022)))
    return out


@item(yaw=20, pitch=6, fill=.92)
def mask_wax():
    b = K.fuse([S.ball('f', (0, .02, .06), (.345, .25, .50), seg=48), S.ball('ch', (0, -.10, -.34), (.17, .15, .16)), S.ball('c1', (.17, -.10, -.08), (.13, .12, .13)), S.ball('c2', (-.17, -.10, -.08), (.13, .12, .13)),
                S.tube('br', [(-.27, -.10, .17), (-.14, -.215, .20), (0, -.225, .17), (.14, -.215, .20), (.27, -.10, .17)], [.04, .052, .045, .052, .04], sub=40), S.tube('no', [(0, -.21, .16), (0, -.275, .02), (0, -.315, -.065)], [.034, .042, .055]), S.ball('n1', (.045, -.25, -.075), (.036, .04, .032)), S.ball('n2', (-.045, -.25, -.075), (.036, .04, .032)),
                S.tube('l1', [(-.10, -.20, -.205), (0, -.248, -.195), (.10, -.20, -.205)], [.014, .032, .014], sub=24), S.tube('l2', [(-.09, -.19, -.25), (0, -.24, -.258), (.09, -.19, -.25)], [.014, .034, .014], sub=24)], .0095, 'mask', 1)
    K.boolean(b, [S.ball('e', (s * .135, -.255, .085), (.082, .085, .048), (0, s * 8, 0)) for s in (-1, 1)] + [S.ball('m', (0, -.27, -.228), (.085, .055, .010)), S.ball('bk', (0, .27, 0), (.6, .22, .8))])
    dr = [(-.30, -.05, .12), (-.24, -.13, -.10), (-.18, -.17, -.28), (.27, -.10, -.02), (.21, -.15, -.22), (.10, -.20, -.40), (-.06, -.22, -.42), (.30, -.04, .25), (.02, -.20, -.46)]
    b = K.fuse([b, S.wax_drips('d', dr, (.14, .34), (.020, .034), 6), S.tube('cry', [(-.14, -.225, .06), (-.155, -.235, -.05), (-.15, -.23, -.17)], [.012, .016, .026]), S.tube('cry', [(.15, -.22, .05), (.165, -.23, -.03)], [.012, .024])], .0085, 'mask', 1, t.wax)
    K.displace(b, .006, 6, 3, 4)
    rd = S.ball('dk', (0, .0, .06), (.29, .10, .40), seg=24, mat=t.void)
    ly = [S.tube('lid', [(s * .075, -.185, .080), (s * .135, -.205, .062), (s * .195, -.165, .076)], [.010, .020, .010], sub=16, mat=t.wax) for s in (-1, 1)]
    st = [S.nail('n', (s * .29, -.12, .33), (-s * .25, 1, -.1), .12, .045, seed=3 + s, mat=t.iron) for s in (-1, 1)]
    tie = [S.cloth('tie', [[(s * .30, .02, .33), (s * .31, .05, .30), (s * .32, .08, .27)], [(s * .40, .05, .12), (s * .43, .08, .10), (s * .46, .11, .08)], [(s * .42, .05, -.20), (s * .46, .08, -.22), (s * .50, .11, -.20)]], res=(14, 40), folds=1, fold_amp=.012, torn=.2, rips=1, thick=.016, seed=4 + s, mat=t.ox) for s in (-1, 1)]
    return [b, rd] + ly + st + tie


@item(yaw=30, pitch=12, fill=.92)
def sallet():
    b = loft([(-.12, .37, .40, .52, .04, 2.2, 0), (.02, .375, .41, .47, .03, 2.2, 0), (.20, .36, .40, .42, .02, 2.2, 0), (.36, .29, .33, .34, .02, 2.1, 0), (.47, .17, .20, .20, .02, 2.0, 0), (.505, .001, .001, .001, .02, 2, 0)], .012, t.steel)
    tail = loft([(-.34, .30, .02, .70, .16, 2.2, 0), (-.24, .36, .10, .64, .12, 2.2, 0), (-.12, .372, .395, .53, .04, 2.2, 0)], None, None, thick=.03)
    vis = loft([(-.42, .16, .40, .10, 0, 2.0, 0), (-.28, .30, .475, .10, 0, 2.0, 0), (-.10, .385, .465, .10, 0, 2.0, 0), (.075, .392, .435, .10, 0, 2.0, 0)], None, None, thick=.028)
    K.boolean(vis, [S.box('bk', (0, .55, -.2), (2, 1.0, 2))])
    K.boolean(tail, [S.box('fr', (0, -.62, -.2), (2, .8, 2))])
    v = K.fuse([vis], .011, 'visor', 1, t.steel_dk)
    ey = [S.box('e', (s * .17, -.42, -.03), (.23, .30, .040), (0, s * 7, s * 20)) for s in (-1, 1)]
    tr = [S.box('t', (s * x, -.44, z), (.022, .24, l), (0, s * 4, 0)) for s in (-1, 1) for x, z, l in ((.075, -.21, .20), (.145, -.19, .24), (.215, -.165, .17))]
    K.boolean(v, ey + tr)
    crest = S.tube('cr', [(0, -.40, .10), (0, -.36, .30), (0, -.17, .485), (0, .06, .54), (0, .30, .42), (0, .46, .10)], [(.020, .030), (.024, .034), (.026, .036), (.026, .036), (.022, .032), (.014, .02)], sub=60, mat=t.steel)
    K.dent(b, 12, (.06, .12), .10, 5)
    K.displace(b, .003, 6, 3, 2)
    K.displace(v, .003, 7, 3, 3)
    tl = K.fuse([tail], .012, 'tail', 1, t.steel)
    out = [b, tl, v, crest, S.ball('dk', (0, .02, -.05), (.31, .33, .30), seg=24, mat=t.void)]
    out += [S.lathe('pv', [(.06, 0), (.055, .025), (.02, .045), (.001, .046)], 20, loc=(s * .392, -.02, .03), rot=(0, s * 90, 0), mat=t.bronze) for s in (-1, 1)]
    out += [S.ball('rv', (math.cos(a) * .385, .03 + math.sin(a) * (.42 if math.sin(a) < 0 else .48), .13), .018, seg=8, mat=t.bronze) for a in np.linspace(0, 6.283, 20, endpoint=False)]
    return out


@item(yaw=20, pitch=10, fill=.92)
def coif():
    o = K.fuse([S.ball('h', (0, .03, .20), (.31, .34, .37), seg=40), loft([(-.60, .56, .42, .40, .03, 2.2, -.08), (-.42, .54, .38, .38, .03, 2.2, 0), (-.25, .40, .32, .33, .03, 2.2, 0), (-.08, .30, .30, .31, .02, 2.2, 0), (.10, .30, .32, .32, .02, 2.1, 0)])], .011, 'coif', 2, t.steel)
    K.boolean(o, [S.ball('f', (0, -.34, .14), (.185, .30, .235))])
    K.boolean(o, [S.ball('f2', (0, -.10, .13), (.20, .22, .22))])
    K.remesh(o, .0072)
    K.displace(o, .035, 2.6, 2, 5, vector=True)
    K.displace(o, .018, 4, 2, 6, 'ridged', stretch=(1, 1, .4), mask=lambda p, n: (p[:, 2] < -.1) * 1.0)
    mail(o, .062, .017)
    rim = S.tube('rim', [(math.sin(a) * .195, -.285 - .035 * math.cos(a * 2) + .05 * abs(math.sin(a)), .14 + math.cos(a) * .245) for a in np.linspace(0, 6.283, 30, endpoint=False)], .026, seg=10, sub=60, closed=True, mat=t.leather)
    out = [o, rim, S.ball('dk', (0, .0, .13), (.225, .20, .25), seg=24, mat=t.void)]
    out.append(S.rope('cd', [(math.cos(a) * .325, .025 + math.sin(a) * .355, .33 + .03 * math.sin(a)) for a in np.linspace(0, 6.283, 50)], .020, 3, pitch=4, mat=t.leather))
    out.append(S.nail('n', (0, -.37, .335), (0, 1, 0), .1, .05, seed=4, mat=t.bronze))
    return out


# --- armour ----------------------------------------------------------------------------------------------------------
def torso(mat, vx=.013, waist=.33, belly=.0, thick=0.0):
    return loft([(-.40, waist * 1.20, .26, .24, 0, 2.3, 0), (-.26, waist, .235 + belly, .22, 0, 2.3, 0), (-.05, .385, .285, .25, 0, 2.4, 0), (.16, .425, .315, .27, 0, 2.4, 0), (.33, .38, .27, .26, .01, 2.4, 0), (.42, .24, .19, .20, .02, 2.2, 0), (.46, .17, .15, .16, .02, 2.1, 0)], vx, mat, thick=thick)


def pauldron(s, k=1.0, mat=None, seed=0, trim=None):
    out = []
    for i, (dx, dz, r) in enumerate(((0, 0, 1.0), (.055, -.105, .90), (.085, -.20, .78))):
        q = S.ball('p', (0, 0, 0), (.225 * r * k, .235 * r * k, .175 * r * k), (0, s * 24, 0), 36)
        K.boolean(q, [S.box('c', (0, 0, -.52 * k), (2, 2, 1.0 * k), (0, s * 20, 0))])
        S.place(q, (s * (.43 + dx * k), .0, .30 + dz * k + .03 * k))
        K.remesh(q, .011)
        K.displace(q, .004, 7, 3, seed + i)
        set_mat(q, mat or t.steel)
        out.append(q)
    return out


@item(yaw=20, pitch=10, fill=.94)
def plate_penitent():
    b = torso(t.steel)
    S.deform(b, lambda p, n: p + np.outer(np.exp(-(p[:, 0] / .05) ** 2) * (p[:, 1] < 0) * np.clip((p[:, 2] + .35) * 3, 0, 1) * .035, (0, -1, 0)))
    K.dent(b, 14, (.06, .13), .10, 3)
    K.chip(b, 14, (.02, .05), .4, 4)
    out = [b]
    for i in range(4):                                                   # skirt of lames
        z = -.42 - i * .085
        out.append(ham(loft([(z - .06, .43 + i * .030, .30 + i * .018, .27, 0, 2.4, -.02), (z + .045, .40 + i * .030, .275 + i * .018, .25, 0, 2.4, 0)], None, t.steel_dk, thick=.024), .011, .004, 6, 7 + i))
    out += pauldron(1, 1.34, t.steel, 3) + pauldron(-1, .92, t.steel, 9)
    out.append(ham(loft([(.38, .22, .20, .21, .02, 2.1, -.03), (.50, .205, .195, .20, .02, 2.1, 0), (.56, .215, .205, .21, .02, 2.1, 0)], None, t.steel_dk, thick=.026), .010, .003, 8, 4))
    cl = S.cloth('tab', [[(-.17, -.33, .27), (0, -.365, .29), (.17, -.33, .27)], [(-.17, -.345, .05), (0, -.375, .05), (.17, -.345, .05)], [(-.16, -.30, -.28), (0, -.325, -.28), (.16, -.30, -.28)], [(-.17, -.365, -.55), (0, -.385, -.55), (.17, -.365, -.55)], [(-.18, -.385, -.86), (0, -.41, -.88), (.18, -.385, -.86)]],
                 res=(50, 120), folds=3, fold_amp=.016, torn=.18, rips=4, thick=.018, seed=6, mat=t.linen)
    out.append(cl)
    out += [S.place(o, (0, -.405, -.02), (3, 0, 0)) for o in (S.plate('v', [(-.024, .16), (.024, .16), (.004, -.30), (-.004, -.30)], .026, .008, wobble=.002, mat=t.ox), S.plate('h', [(-.085, .16), (.085, .16), (.08, .205), (-.08, .205)], .028, .008, wobble=.002, mat=t.ox))]
    out.append(ham(oring(.36, .29, -.34, .045, .085, t.leather, drop=0), .010, .003, 8, 6))
    out.append(S.box('bk', (.13, -.31, -.34), (.11, .05, .12), (0, 0, 8), mat=t.bronze))
    out += [S.ball('rv', (s * (.45 + .09 * math.cos(a)) + (.02 if s > 0 else -.02), -.23, .30 + .13 * math.sin(a)), .020, seg=8, mat=t.bronze) for s in (-1, 1) for a in (.4, 1.5, 2.6)]
    return out


def arms(mat, seed=0, spread=.62, end=-.32, r=(.15, .13, .115), vx=.012, folds=.016):
    return [limb_cloth([(s * .33, .01, .30), (s * .48, .0, .12), (s * spread * .97, -.03, -.10), (s * spread, -.06, end)], [r[0], r[0], r[1], r[2]], folds, seed + s, mat, vx) for s in (-1, 1)]


@item(yaw=18, pitch=10, fill=.94)
def robe_mourner():
    b = S.cloth('b', [ring_(0, .30, .24, .36), ring_(0, .33, .25, .15), ring_(0, .29, .22, -.15), ring_(0, .38, .30, -.50), ring_(0, .50, .40, -.95)], closed=True, res=(190, 110), folds=9, fold_amp=.036, fold_top=.18, torn=.08, rips=4, thick=.03, seed=4, mat=t.wool)
    out = [b]
    for s in (-1, 1):                                                    # wide sleeves
        q = S.cloth('sl', [ring3((s * .30, .0, .30), .15, .14, (s, 0, -.6)), ring3((s * .50, -.03, .0), .16, .15, (s * .5, 0, -1)), ring3((s * .62, -.07, -.40), .20, .16, (s * .2, 0, -1))], closed=True, res=(80, 60), folds=5, fold_amp=.024, torn=.16, rips=2, thick=.028, seed=8 + s, mat=t.wool)
        out.append(q)
        out.append(S.ball('dk', (s * .615, -.07, -.34), (.15, .12, .03), (0, s * 10, 0), 16, t.void))
    hood = K.fuse([S.tube('hd', [(-.24, -.10, .36), (-.27, .10, .44), (0, .22, .52), (.27, .10, .44), (.24, -.10, .36), (0, -.20, .24)], [.085, .10, .12, .10, .085, .075], sub=60, closed=True, seg=16), S.ball('sh', (0, .05, .30), (.36, .24, .14))], .012, 'hood', 1, t.wool)
    K.displace(hood, .03, 4, 3, 5, 'ridged', stretch=(1, 1, 1))
    out += [hood, S.ball('dk', (0, .02, .46), (.18, .14, .05), seg=20, mat=t.void)]
    st = S.cloth('st', [[(-.10, -.27, .30), (0, -.30, .30), (.10, -.27, .30)], [(-.09, -.285, .0), (0, -.30, .0), (.09, -.285, .0)], [(-.09, -.30, -.25), (0, -.315, -.25), (.09, -.30, -.25)], [(-.11, -.40, -.60), (0, -.42, -.60), (.11, -.40, -.60)], [(-.12, -.47, -.86), (0, -.50, -.88), (.12, -.47, -.86)]], res=(36, 110), folds=2, fold_amp=.010, torn=.14, rips=3, thick=.018, seed=5, mat=t.linen)
    out.append(st)
    out += [S.place(o, (0, -.37, -.05), (6, 0, 0)) for o in (S.plate('v', [(-.018, .10), (.018, .10), (.004, -.22), (-.004, -.22)], .03, .008, wobble=.002, mat=t.ox), S.plate('h', [(-.06, .10), (.06, .10), (.055, .135), (-.055, .135)], .03, .008, wobble=.002, mat=t.ox))]
    out.append(S.rope('bl', [(math.cos(a) * .325, math.sin(a) * .275 - .015, -.17 - .02 * math.sin(a * 2)) for a in np.linspace(0, 6.283, 50)], .026, 3, pitch=3, mat=t.rope))
    out.append(S.rope('be', [(.14, -.30, -.18), (.17, -.345, -.32), (.16, -.38, -.46)], .018, 3, pitch=4, mat=t.rope))
    out += bell(.075, .12, (.16, -.40, -.60), mat=t.bronze, vx=.005, lines=False)
    return out


def ring_(cx, rx, ry, z, n=16, cy=0.0):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False) - np.pi / 2
    return np.stack([cx + np.cos(a) * rx, cy + np.sin(a) * ry, np.full(n, float(z))], 1)


def ring3(c, rx, ry, axis, n=12):
    """Ellipse around `axis` (from shoulder to hand)."""
    w = unit(np.asarray(axis, float))
    u = unit(np.cross((0, 1, 0), w))
    v = np.cross(w, u)
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    return np.asarray(c, float) + np.outer(np.cos(a) * rx, u) + np.outer(np.sin(a) * ry, v)


@item(yaw=18, pitch=10, fill=.94)
def hauberk():
    b = K.fuse([loft([(-.78, .47, .33, .31, 0, 2.2, -.02), (-.45, .42, .29, .27, 0, 2.3, 0), (-.20, .36, .25, .23, 0, 2.3, 0), (.05, .39, .28, .25, 0, 2.3, 0), (.26, .40, .26, .24, .01, 2.3, 0), (.38, .26, .19, .20, .02, 2.2, 0), (.42, .18, .16, .17, .02, 2.2, 0)])] + [S.tube('a', [(s * .30, .01, .25), (s * .47, .0, .12), (s * .61, -.03, -.16)], [.16, .155, .145], seg=20, sub=24) for s in (-1, 1)], .012, 'hb', 2, t.rust)
    K.boolean(b, [S.ball('nk', (0, -.02, .47), (.155, .16, .16)), _prism([(x, y, z) for y in (-.6, .6) for x, z in ((-.05, -1.0), (.05, -1.0), (.0, -.50))], 3)] + [S.ball('sl', (s * .64, -.03, -.24), (.13, .11, .10), (0, s * 20, 0)) for s in (-1, 1)] + [S.ball('h1', (.21, -.29, -.52), (.07, .12, .09), (0, 30, 0)), S.ball('h2', (-.17, -.30, .08), (.05, .12, .065), (0, -20, 0))])
    K.remesh(b, .0078)
    K.displace(b, .028, 2.6, 2, 5, vector=True)
    K.displace(b, .020, 3.5, 2, 6, 'ridged', stretch=(1, 1, .35), mask=lambda p, n: (p[:, 2] < -.25) * 1.0)
    mail(b, .062, .018)
    out = [b, S.ball('dk', (0, 0, -.1), (.30, .19, .50), seg=24, mat=t.void), S.ball('dk2', (0, 0, -.55), (.36, .22, .22), seg=20, mat=t.void)]
    out.append(ham(oring(.385, .285, -.20, .05, .11, t.leather), .010, .004, 7, 6))
    out.append(S.tube('st', [(.10, -.305, -.24), (.13, -.325, -.42), (.12, -.345, -.56)], np.tile([1., 1.], (3, 1)), sub=20, up=(0, 1, 0), section=np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (.075, .022), mat=t.leather))
    bk = oring(.075, .062, 0, .026, .026, t.bronze, (0, -.315, -.20), (90, 0, 0), 30)
    out += [bk, S.nail('pin', (-.07, -.34, -.20), (1, 0, 0), .15, .022, seed=3, mat=t.bronze)]
    out.append(S.tube('nk', [(math.cos(a) * .185, .0 + math.sin(a) * .185, .395 + .03 * math.sin(a)) for a in np.linspace(0, 6.283, 24, endpoint=False)], .030, seg=10, sub=60, closed=True, mat=t.leather))
    return out


@item(yaw=18, pitch=10, fill=.92, glow=.7)
def cuirass_bell():
    b = S.lathe('b', [(.15, .50), (.24, .485), (.335, .42), (.37, .30), (.375, .10), (.40, -.12), (.455, -.34), (.54, -.50), (.565, -.545)], 72, .006, 3, thick=.035, mat=t.bronze)
    S.place(b, scale=(1, .78, 1))
    K.remesh(b, .0115)
    for z, w in ((-.46, .016), (-.38, .011), (.17, .011), (.23, .011), (.40, .012)):
        S.deform(b, lambda p, n, z=z, w=w: p + n * (np.exp(-((p[:, 2] - z) / w) ** 2) * .016 * (np.einsum('ij,ij->i', p[:, :2], n[:, :2]) > 0))[:, None])
    K.dent(b, 14, (.07, .14), .10, 4)
    way = [(.16, -.42, -.60), (.08, -.38, -.38), (.17, -.33, -.18), (.06, -.30, .0), (.13, -.29, .15)]
    cr = S.tube('cr', way, [(.065, .16), (.046, .16), (.036, .16), (.026, .16), (.004, .14)], up=(0, 1, 0), seg=8, sub=26)
    K.displace(cr, .035, 7, 2, 5, vector=True)
    K.boolean(b, [cr, S.ball('a1', (.43, 0, .30), (.13, .17, .17)), S.ball('a2', (-.43, 0, .30), (.13, .17, .17))])
    em = loft([(-.50, .40, .30, .30, 0, 2, 0), (-.1, .31, .235, .23, 0, 2, 0), (.2, .27, .205, .2, 0, 2, 0)], .010, M.coals('coals', 2.6, **t.N))
    x, _, z = np.array(way).T
    p = co(em)
    off = np.abs(p[:, 0] - np.interp(p[:, 2], z, x)) / np.interp(p[:, 2], z, (.085, .065, .055, .045, .02))
    lump = noise.fbm(p, 22, 3, 7)
    mg.util.set_attr(em, 'heat', np.clip((.80 * (1 - np.clip(off, 0, 1) ** 1.8) + .32 * np.exp(-(off / .22) ** 2)) * (1.16 - .95 * mg.util.smoothstep(-.30, .45, lump)) * mg.util.smoothstep(.16, -.20, p[:, 2]) + .10, 0, 1))
    out = [b, em]
    out += [q for s, k in ((1, 1.0), (-1, 1.0)) for q in pauldron(s, k, t.steel_dk, 4 + s)[:2]]
    out.append(ham(loft([(.44, .20, .19, .19, .0, 2.1, -.02), (.57, .19, .18, .19, .0, 2.1, 0), (.62, .205, .195, .20, .0, 2.1, 0)], None, t.steel_dk, thick=.028), .010, .003, 8, 4))
    for s in (-1, 1):
        out.append(S.tube('st', [(s * .17, -.20, .50), (s * .22, -.275, .36), (s * .25, -.30, .20)], np.tile([1., 1.], (3, 1)), sub=20, up=(0, 1, 0), section=np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (.075, .026), mat=t.leather))
        out.append(S.nail('n', (s * .25, -.325, .22), (0, 1, 0), .08, .038, seed=2 + s, mat=t.iron))
    out.append(S.ball('cl', (0, -.05, -.66), (.095, .095, .12), seg=24, mat=t.iron))
    out.append(S.tube('cls', [(0, -.03, -.35), (0, -.05, -.60)], [.03, .04], mat=t.iron))
    return out


@item(yaw=18, pitch=12, fill=.94)
def mantle_frost():
    b = S.cloth('b', [ring_(0, .24, .20, .36), ring_(0, .44, .30, .16), ring_(0, .50, .33, -.15), ring_(0, .55, .37, -.50), ring_(0, .60, .42, -.82)], closed=True, res=(190, 110), folds=9, fold_amp=.045, fold_top=.12, torn=.14, rips=6, thick=.03, seed=4, mat=t.frostwool)
    K.boolean(b, [_prism([(x, y, z) for y in (-.9, -.05) for x, z in ((-.17, -1.1), (.13, -1.1), (.015, .14), (-.015, .14))], 4)])
    out = [b, S.ball('dk', (0, .06, -.30), (.36, .20, .50), seg=24, mat=t.void)]
    r = S.rng(5)
    fur = []
    for i in range(130):
        a = r.uniform(0, 6.28)
        e = r.uniform(0, 1)
        rx, ry = .27 + .19 * e, .22 + .12 * e
        p = np.array([math.cos(a) * rx, math.sin(a) * ry, .43 - .17 * e])
        d = unit(np.array([math.cos(a), math.sin(a) * .8, -.55 - .9 * e]) + r.normal(0, .25, 3))
        L = r.uniform(.11, .20)
        fur.append(S.tube('f', [p, p + d * L * .5 + (0, 0, .02), p + d * L], [.045, .036, .004], seg=7, sub=6))
    fr = K.fuse(fur + [S.tube('c', [(math.cos(a) * .32, math.sin(a) * .25, .36) for a in np.linspace(0, 6.283, 20, endpoint=False)], .10, sub=50, closed=True)], .0095, 'fur', 0, t.fur)
    out.append(fr)
    hexa = np.array([(math.cos(a), math.sin(a)) for a in np.arange(6) * math.pi / 3 + .3])
    for i, (x, l) in enumerate(((-.45, .22), (-.39, .36), (-.32, .15), (-.24, .24), (.30, .13), (.37, .27), (.44, .40), (.50, .18))):
        y = -.40 * math.sqrt(max(.05, 1 - (x / .62) ** 2)) - .02
        out.append(S.tube('ic', [(x, y, .20), (x, y - .02, .20 - l * .5), (x + .01, y - .02, .20 - l)], [.040, .026, .002], sub=8, section=hexa, twist=20, mat=t.ice))
    out += [S.lathe('cl', [(.095, 0), (.09, .03), (.06, .045), (.05, .03), (.001, .035)], 30, loc=(0, -.41, .17), rot=(90, 0, 0), mat=t.silver), S.nail('cn', (.10, -.47, .24), (-1, .05, -.7), .30, .040, seed=4, mat=t.silver)]
    out += [S.chain('ch', [(s * .30, -.34, .22), (s * .16, -.42, .09), (0, -.44, .13)], .05, .010, seed=4 + s, mat=t.silver) for s in (-1, 1)]
    return out


@item(yaw=16, pitch=10, fill=.94)
def rags_saint():
    b = S.cloth('b', [ring_(0, .25, .19, .38), ring_(0, .35, .25, .20), ring_(0, .31, .22, -.12), ring_(0, .39, .28, -.45), ring_(0, .46, .34, -.90)], closed=True, res=(200, 130), folds=8, fold_amp=.032, fold_top=.22, torn=.36, rips=9, holes=9, thick=.022, seed=14, mat=t.linen)
    out = [b, loft([(-.55, .30, .20, .20, 0, 2, 0), (-.1, .25, .165, .17, 0, 2, 0), (.3, .22, .14, .15, 0, 2, 0)], .02, t.void)]
    for s, L in ((-1, -.22), (1, -.36)):
        out.append(S.cloth('sl', [ring3((s * .27, .0, .28), .13, .12, (s, 0, -.7)), ring3((s * .43, -.02, .06), .13, .12, (s * .6, 0, -1)), ring3((s * .53, -.05, L), .15, .12, (s * .3, 0, -1))], closed=True, res=(70, 60), folds=4, fold_amp=.022, torn=.42, rips=4, holes=2, thick=.022, seed=18 + s, mat=t.linen))
    out.append(S.tube('nk', [(math.cos(a) * .235, math.sin(a) * .185, .385 + .035 * math.sin(a)) for a in np.linspace(0, 6.283, 24, endpoint=False)], .032, seg=10, sub=60, closed=True, mat=t.linen))
    out.append(S.rope('bl', [(math.cos(a) * .35, math.sin(a) * .265, -.13 - .02 * math.sin(a * 2)) for a in np.linspace(0, 6.283, 50)], .026, 3, pitch=3, mat=t.rope))
    out += [S.rope('be', [(-.10, -.29, -.14), (-.14, -.33, -.32), (-.12, -.35, -.52)], .019, 3, pitch=4, mat=t.rope), S.ball('kn', (-.10, -.30, -.15), (.05, .04, .05), seg=12, mat=t.rope), S.nail('n', (-.12, -.36, -.50), (0, .1, -1), .24, .045, seed=3, mat=t.iron)]
    sh = S.cloth('sw', [[(-.34, -.10, .30), (-.26, -.22, .37), (-.16, -.25, .39)], [(.02, -.315, .02), (.08, -.30, .10), (.13, -.28, .18)], [(.26, -.24, -.14), (.30, -.20, -.06), (.33, -.14, .02)]], res=(30, 70), folds=3, fold_amp=.016, fold_top=.6, torn=.1, rips=2, thick=.024, seed=7, mat=t.ox)
    out.append(sh)
    return out


# --- rings -----------------------------------------------------------------------------------------------------------
def finger(mat, w=.13, h=.20, R=.40, seed=0, dents=8, vx=.011, sq=True):
    """Ring standing on its edge, seen a little from above: axis along Y."""
    o = oring(R, R, 0, w, h, mat, n=96, sq=sq)
    ham(o, vx, .006, 5, seed, dents, 6)
    return S.place(o, (0, 0, 0), (90, 0, 0))


def on_ring(objs, R=.46):
    return [S.place(o, (0, 0, R)) for o in objs]


RING = dict(yaw=34, pitch=22, fill=.88)


@item(**RING)
def ring_iron():
    out = [finger(t.steel_dk, .13, .26, seed=3, dents=16)]
    for y in (-.115, .115):
        q = oring(.475, .475, 0, .035, .040, t.steel, n=96)
        out.append(S.place(q, (0, 0, 0), (90, 0, 0)))
        S.place(out[-1], (0, y, 0))
    for i in range(12):
        a = i / 12 * 2 * math.pi + .1
        d = np.array([math.cos(a), 0, math.sin(a)])
        out.append(S.ball('r', d * .475, (.042, .042, .042), seg=12, mat=t.bronze if i % 3 == 0 else t.steel))
    return out


@item(**{**RING, 'yaw': 18})
def ring_signet():
    out = [finger(t.bronze, .10, .16, seed=4)]
    pl = K.fuse([S.lathe('pl', [(.30, 0), (.315, .05), (.30, .11), (.255, .125), (.245, .10), (.001, .10)], 48), S.tube('n', [(-.30, 0, -.05), (0, 0, .02), (.30, 0, -.05)], [.09, .15, .09])], .010, 'pl', 1, t.bronze)
    S.place(pl, (0, 0, 0), (0, 0, 0), (1, .84, 1))
    bl = [S.place(S.plate('b', [(x * .62, z * .62) for x, z in [(-.06, .30), (.06, .30), (.10, .20), (.115, .0), (.15, -.12), (.24, -.22), (.24, -.27), (-.24, -.27), (-.24, -.22), (-.15, -.12), (-.115, .0), (-.10, .20)]], .05, .008, wobble=.002, mat=t.brass), (0, 0, .115), (-90, 0, 0))]
    wv = [S.tube('w', [(x, -.115 - .035 * i + .02 * math.sin(x * 26 + i), .112) for x in np.linspace(-.17 + .03 * i, .17 - .03 * i, 9)], .012, sub=30, mat=t.brass) for i in range(2)]
    for o in [pl] + bl + wv:
        S.place(o, (0, 0, .41), (52, 0, 0))
    vd = S.lathe('vd', [(.24, .0), (.24, .012), (.001, .014)], 40, smooth_profile=False, mat=t.wax_blk)
    S.place(vd, (0, 0, .095), (0, 0, 0), (1, .84, 1))
    S.place(vd, (0, 0, .41), (52, 0, 0))
    return out + [pl, vd] + bl + wv


@item(**RING)
def ring_bone():
    out = []
    r = S.rng(3)
    n = 9
    for i in range(n):                                                   # a finger's worth of small bones, wired together
        a0, a1 = i / n * 2 * math.pi, (i + 1) / n * 2 * math.pi
        p = [np.array([math.cos(a), 0, math.sin(a)]) * .42 for a in np.linspace(a0 + .02, a1 - .02, 5)]
        k = r.uniform(.92, 1.1)
        q = K.fuse([S.tube('b', p, np.array([.095, .070, .062, .072, .098]) * k, seg=16, sub=14), S.ball('e', p[0] + (0, .035, 0), .07 * k), S.ball('e', p[0] - (0, .035, 0), .07 * k), S.ball('e', p[-1] + (0, .04, 0), .07 * k), S.ball('e', p[-1] - (0, .04, 0), .07 * k)], .0095, 'bone', 1, t.bone)
        K.displace(q, .008, 7, 3, i)
        out.append(q)
        w = np.array([math.cos(a0), 0, math.sin(a0)])
        out.append(S.tube('wr', [w * .42 + np.array([w[0] * math.cos(b) * .105, math.sin(b) * .115, w[2] * math.cos(b) * .105]) for b in np.linspace(0, 6.283, 14, endpoint=False)], .015, sub=30, closed=True, mat=t.iron))
    out += on_ring([S.place(S.skull('sk', (0, 0, 0), .36, yaw=0, pitch=0, jaw=False, seed=4, mat=t.bone), (0, 0, .13), (20, 0, 0))], .40)
    return out


@item(**{**RING, 'glow': .8})
def ring_ember():
    b = finger(t.steel_dk, .12, .20, seed=6, dents=10)
    ck = [S.tube('ck', [(math.cos(a) * .49, y, math.sin(a) * .49) for a, y in zip(np.linspace(a0, a0 + .9, 7), (-.06, .04, -.02, .06, .0, .05, -.04))], [.022, .02, .018, .018, .015, .012, .004], seg=5, sub=24) for a0 in (.15, 2.1, 3.6, 5.0)]
    for i, c in enumerate(ck):
        K.displace(c, .02, 11, 2, i, vector=True)
    K.boolean(b, ck)
    out = [b, S.place(oring(.395, .395, 0, .09, .17, t.ember, n=80), (0, 0, 0), (90, 0, 0))]
    gem = S.ball('g', (0, 0, .13), (.20, .18, .17), seg=14, mat=glass('coal', '#3a0a04', '#e04410', '#ffb050', 1.5, .25, 4.5, core=.6))
    K.displace(gem, .07, 5, 2, 3, vector=True)
    claws = [bar([(math.cos(a) * .17, math.sin(a) * .15, -.06), (math.cos(a) * .245, math.sin(a) * .22, .10), (math.cos(a) * .16, math.sin(a) * .14, .28)], [.042, .038, .008], i, square=True, sub=14, mat=t.steel_dk) for i, a in enumerate(np.arange(5) * 1.2566 + .3)]
    return out + on_ring([gem, S.ball('bs', (0, 0, -.03), (.20, .17, .09), mat=t.steel_dk)] + claws, .44)


@item(**{**RING, 'glow': .5})
def ring_frost():
    out = [finger(t.silver, .10, .17, seed=7)]
    hexa = np.array([(math.cos(a), math.sin(a)) for a in np.arange(6) * math.pi / 3 + .3])
    ice = []
    for i, (x, y, dx, dy, L, w) in enumerate(((0, 0, .02, -.03, .48, .10), (.10, -.02, .15, -.03, .34, .075), (-.11, 0, -.17, -.02, .30, .075), (.02, -.09, .05, -.17, .26, .06), (-.03, .09, -.06, .16, .30, .065), (.17, .05, .27, .06, .20, .05), (-.18, -.04, -.27, -.08, .18, .05))):
        o = S.tube('i', [(x, y, -.03), (x + dx * .55, y + dy * .55, L * .55), (x + dx, y + dy, L)], [w * .9, w, .004], sub=10, section=hexa, twist=12, mat=t.ice)
        K.remesh(o, .009)
        K.chip(o, 5, (.03, .06), .5, i)
        ice.append(o)
    out += on_ring(ice + [S.lathe('cup', [(.12, -.06), (.20, .0), (.23, .06), (.20, .07)], 36, thick=.03, mat=t.silver)], .44)
    r = S.rng(4)
    out += [S.place(S.ball('fr', (0, 0, 0), (.045, .05, .035), (r.uniform(0, 90), 0, r.uniform(0, 90)), 8, t.ice), np.array([math.cos(a), r.uniform(-.2, .2), math.sin(a)]) * (.47, .3, .47)) for a in r.uniform(.2, 2.9, 16)]
    return out


@item(yaw=24, pitch=20, fill=.90)
def ring_nail():
    a = np.linspace(-1.15, 5.45, 40)
    f = np.linspace(0, 1, 40)
    R = .42 + .02 * np.sin(a * 2)
    pts = np.stack([np.cos(a + 1.2) * R, -.14 + f * .30, np.sin(a + 1.2) * R], 1)
    rad = np.interp(f, (0, .1, .75, 1), (.080, .074, .052, .004))
    sq = np.array([(1, .75), (.75, 1), (-.75, 1), (-1, .75), (-1, -.75), (-.75, -1), (.75, -1), (1, -.75)])
    n = S.tube('n', pts, rad, sub=110, section=sq, twist=50, mat=t.steel)
    K.remesh(n, .0095)
    K.displace(n, .010, 5, 3, 4)
    K.dent(n, 14, (.04, .08), .2, 5)
    d = unit(pts[0] - pts[1])
    h = S.tube('h', [pts[0] - d * .03, pts[0] + d * .015, pts[0] + d * .06], [.13, .185, .12], sub=6, section=sq, twist=12, mat=t.steel)
    ham(h, .010, .008, 6, 3, 6)
    return [n, h, S.tube('wr', [pts[20] + np.array([math.cos(b) * .07 * np.cos(a[20] + 1.2), math.sin(b) * .085, math.cos(b) * .07 * np.sin(a[20] + 1.2)]) for b in np.linspace(0, 6.28, 14, endpoint=False)], .016, sub=30, closed=True, mat=t.bronze)]


# --- amulets ---------------------------------------------------------------------------------------------------------
AMU = dict(yaw=16, pitch=8, frame=(0, .02, .74))


@item(**AMU)
def amulet_bell():
    o = bell(.37, .66, (0, 0, -.50), mat=t.bronze, vx=.0095)
    cr = S.tube('cr', [(.13, -.36, -.54), (.15, -.28, -.38), (.08, -.22, -.24), (.13, -.21, -.10)], [(.034, .14), (.027, .14), (.019, .14), (.003, .12)], up=(0, 1, 0), seg=8, sub=18)
    K.displace(cr, .03, 8, 2, 5, vector=True)
    K.boolean(o[0], [cr])
    cl = [S.ball('cl', (.02, -.06, -.56), (.075, .075, .085), seg=18, mat=t.iron)]
    dv = [S.place(q, (-.03, -.235, -.10), (10, 0, 0)) for q in (S.plate('v', [(-.022, .10), (.022, .10), (.004, -.17), (-.004, -.17)], .03, .008, wobble=.002, mat=t.brass), S.plate('h', [(-.07, .10), (.07, .10), (.065, .14), (-.065, .14)], .03, .008, wobble=.002, mat=t.brass))]
    return o + cl + dv + necklace(.34)


@item(**AMU)
def amulet_tooth():
    out = []
    for i, (x, L, w, b) in enumerate(((0, .86, .125, .11), (-.27, .56, .080, .08), (.27, .50, .076, .08))):
        q = S.tube('t', [(x, 0, .20), (x - b * .9, -.03, .20 - L * .30), (x - b * .5, -.03, .20 - L * .68), (x + b * 1.3, .03, .20 - L)], [(w, w * .85), (w * .86, w * .74), (w * .50, w * .44), (.003, .003)], seg=20, sub=46, mat=t.bone)
        K.remesh(q, .0085)
        K.displace(q, .007, 6, 3, i, 'ridged', stretch=(1, 1, .10))
        out.append(q)
        out.append(ham(S.lathe('cap', [(w * 1.16, .06), (w * 1.18, .10), (w * 1.05, .19), (w * .5, .235), (.001, .24)], 30, .004, i, thick=.018, loc=(x, 0, 0), mat=t.bronze), .009, .003, 9, i, 4))
        out.append(S.tube('e', [(x + math.cos(a) * .045, 0, .25 + math.sin(a) * .045) for a in np.linspace(0, 6.283, 12, endpoint=False)], .015, sub=20, closed=True, mat=t.bronze))
    out.append(S.tube('bar', [(-.36, 0, .285), (0, 0, .31), (.36, 0, .285)], .022, sub=20, mat=t.leather))
    return out + necklace(.36)


@item(**{**AMU, 'glow': .7})
def amulet_reliquary():
    o = [(-.27, -.58), (.27, -.58), (.27, .0), (.22, .10), (.10, .22), (0, .30), (-.10, .22), (-.22, .10), (-.27, .0)]
    b = _prism([(x, y, z) for y in (-.10, .10) for x, z in o], len(o))
    K.boolean(b, _prism([(x, y, z) for y in (-.3, -.04) for x, z in [(-.17, -.45), (.17, -.45), (.17, -.04), (.10, .08), (0, .16), (-.10, .08), (-.17, -.04)]], 7))
    b = ham(set_mat(b, t.brass) or b, .0095, .003, 8, 3, 6)
    out = [b]
    fr = S.tube('fr', [(x * 1.02, -.10, z) for x, z in o], .030, sub=120, closed=True, seg=9, mat=t.brass)
    out += [fr, S.box('gl', (0, -.035, -.17), (.36, .02, .60), mat=glass('rel', '#5a2a08', '#f09a3a', '#fff0c0', 1.5, .2, 3, core=.5))]
    out += [S.tube('b', [(x, -.095, -.46), (x, -.095, .08 - abs(x) * .7)], .013, mat=t.brass) for x in (-.085, .085)] + [S.tube('b', [(-.18, -.095, z), (.18, -.095, z)], .013, mat=t.brass) for z in (-.30, -.10)]
    fb = K.fuse([S.tube('fb', [(-.02, -.07, -.42), (.01, -.075, -.2), (.0, -.07, .0)], [.030, .022, .028]), S.ball('k', (-.04, -.07, -.43), .034), S.ball('k', (.005, -.07, -.44), .034), S.ball('k', (-.015, -.07, .015), .032), S.ball('k', (.02, -.07, .01), .030)], .007, 'fb', 1, t.bone)
    out.append(fb)
    out += [S.lathe('fn', [(.05, 0), (.03, .03), (.045, .06), (.012, .10), (.001, .13)], 16, loc=(x, 0, z), mat=t.brass) for x, z in ((-.27, .02), (.27, .02))]
    out += [S.ball('r', (x, -.125, z), .024, seg=10, mat=t.brass) for x in (-.27, .27) for z in (-.56, -.36, -.16)]
    out += [S.box('bs', (0, 0, -.60), (.66, .26, .06), mat=t.brass)]
    return out + necklace(.38)


@item(**AMU)
def amulet_wax():
    s = S.lathe('s', [(.40, .0), (.42, .05), (.40, .10), (.33, .115), (.31, .085), (.001, .085)], 60, .05, 6, mat=t.wax_red)
    S.place(s, (0, .0, 0), (90, 0, 0))
    bl = [(x * .85, z * .85) for x, z in [(-.055, .27), (.055, .27), (.09, .18), (.105, .0), (.14, -.10), (.23, -.19), (.23, -.24), (.05, -.24), (.0, -.31), (-.05, -.24), (-.23, -.24), (-.23, -.19), (-.14, -.10), (-.105, .0), (-.09, .18)]]
    s = K.fuse([s, S.place(S.plate('b', bl, .06, .006, wobble=.002), (0, -.095, .01)), S.wax_drips('d', [(-.30, -.05, -.24), (-.18, -.06, -.34), (.05, -.05, -.40), (.24, -.05, -.30)], (.10, .24), (.030, .044), 4)], .0085, 'seal', 1, t.wax_red)
    K.displace(s, .010, 5, 3, 4)
    K.chip(s, 8, (.04, .09), .5, 3)
    S.place(s, (0, 0, -.14))
    rb = [S.cloth('rb', [[(x - .07, .03, .06), (x, .02, .06), (x + .07, .03, .06)], [(x * 1.4 - .07, .03, -.3), (x * 1.4, .02, -.3), (x * 1.4 + .07, .03, -.3)], [(x * 2.0 - .07, .04, -.68), (x * 2.0, .02, -.70), (x * 2.0 + .07, .04, -.68)]], res=(20, 60), folds=1, fold_amp=.02, torn=.12, rips=1, thick=.018, seed=int(9 + x * 30), mat=t.linen) for x in (-.11, .11)]
    ho = [S.tube('ho', [(math.cos(a) * .44, .02, -.14 + math.sin(a) * .44) for a in np.linspace(0, 6.283, 40, endpoint=False)], .026, sub=90, closed=True, seg=9, mat=t.iron)]
    return [s] + rb + ho + necklace(.33, mat=t.iron)


@item(**{**AMU, 'glow': .7})
def amulet_star():
    out = []
    for i in range(8):
        a = i * math.pi / 4 + math.pi / 2
        L = .46 if i % 2 == 0 else .27
        if i == 4:
            L = .60
        d = np.array([math.cos(a), 0, math.sin(a)])
        q = S.tube('p', [d * .08 + (0, 0, -.12), d * L * .5 + (0, 0, -.12), d * L + (0, 0, -.12)], [(.085, .055), (.055, .04), (.003, .003)] if i % 2 == 0 else [(.06, .04), (.035, .03), (.003, .003)], sub=12, up=(0, 1, 0), section=np.array([(1, 0), (0, 1), (-1, 0), (0, -1)]), mat=t.silver)
        K.remesh(q, .0085)
        K.displace(q, .004, 8, 2, i)
        out.append(q)
    out.append(S.lathe('st', [(.175, 0), (.18, .04), (.15, .07), (.12, .06)], 36, thick=.03, loc=(0, -.03, -.12), rot=(90, 0, 0), mat=t.silver))
    out.append(S.ball('g', (0, -.075, -.12), (.125, .075, .125), seg=36, mat=glass('star', '#140b26', '#53339c', '#c8a8ff', 1.3, .05, 5, seed=1.1, core=.55)))
    out.append(S.tube('rg', [(math.cos(a) * .30, .01, -.12 + math.sin(a) * .30) for a in np.linspace(0, 6.283, 40, endpoint=False)], .020, sub=90, closed=True, seg=9, mat=t.silver))
    return out + necklace(.38, mat=t.silver)


def key(mat, bow, L=.80, teeth=1.0, seed=0, r=.050):
    """Key with the bow at the top (z > 0) and the bit at the bottom, bit towards +X."""
    out = [bar([(0, 0, .12), (0, 0, -L * .5), (0, 0, -L)], [r * 1.05, r, r * .95], seed, seg=14, sub=30, mat=mat)]
    out += [oring(r * 1.45, r * 1.45, z, r * .9, h, mat, n=30, sq=False) for z, h in ((.10, .06), (.02, .04), (-L * .62, .04))]
    k = teeth
    bit = [(.02, 0), (.27 * k, .0), (.27 * k, -.07), (.19 * k, -.07), (.19 * k, -.11), (.27 * k, -.11), (.27 * k, -.24), (.17 * k, -.24), (.17 * k, -.20), (.10 * k, -.20), (.10 * k, -.24), (.02, -.24)]
    b = S.plate('bit', bit, .055, .006, wobble=.003, seed=seed, mat=mat)
    K.boolean(b, [S.box('w', (.145 * k, 0, -.13), (.05, .3, .05))])
    out.append(S.place(b, (0, 0, -L + .27)))
    return out + bow


@item(**{**AMU, 'yaw': 20, 'frame': (0, -.06, .82)})
def amulet_key():
    ow = [S.tube('ow', [(math.cos(a) * .17, 0, .20 + math.sin(a) * .15) for a in np.linspace(0, 6.283, 30, endpoint=False)], .040, sub=60, closed=True, seg=10, mat=t.iron)]
    ow += [S.tube('ow', [(s * .235 + math.cos(a) * .085, 0, .17 + math.sin(a) * .085) for a in np.linspace(0, 6.283, 20, endpoint=False)], .030, sub=40, closed=True, seg=10, mat=t.iron) for s in (-1, 1)]
    ow += [S.nail('n', (0, -.04, .24), (0, .3, -1), .16, .045, seed=3, mat=t.bronze)]
    k = key(t.iron, ow, .74, 1.05, 3, .056)
    for o in k:
        S.place(o, (0, 0, -.02), (0, 0, 0))
    ch = S.chain('c', [(-.05, -.06, -.02), (-.16, -.08, -.16), (-.12, -.09, -.36), (-.02, -.08, -.42)], .055, .011, mat=t.iron)
    return k + [ch] + necklace(.40, mat=t.iron)


# --- materials and loose things ----------------------------------------------------------------------------------------
@item(yaw=20, pitch=26, fill=.92, glow=.8)
def ash_pile():
    h = S.lathe('h', [(.56, -.02), (.50, .03), (.38, .14), (.22, .30), (.09, .42), (.001, .46)], 60, .05, 5, mat=t.ash)
    K.remesh(h, .012)
    K.displace(h, .05, 3, 4, 6, vector=True)
    K.displace(h, .022, 11, 3, 7, 'billow')
    out = [h]
    r = S.rng(8)
    for i in range(34):
        a, d = r.uniform(0, 6.28), math.sqrt(r.uniform(.02, 1.25)) * .50
        s = r.uniform(.035, .085)
        z = .46 * max(0, 1 - d / .55) ** 1.15
        o = S.ball('c', (0, 0, 0), (s, s * .8, s * .6), seg=12, mat=(t.coal, t.coal, t.ember, t.ash)[i % 4])
        K.displace(o, s * .5, .9 / s, 2, i, vector=True)
        out.append(S.place(o, (math.cos(a) * d, math.sin(a) * d, z + s * .25), (r.uniform(0, 90), 0, r.uniform(0, 360))))
    b = [S.tube('b', [(-.30, -.38, .10), (-.12, -.42, .17), (.06, -.40, .13)], [.035, .024, .034], mat=t.bone), S.ball('k', (.075, -.385, .14), .042, mat=t.bone), S.ball('k', (.085, -.42, .12), .040, mat=t.bone), S.nail('n', (.26, -.26, .42), (-.35, .1, -1), .42, .055, seed=3, mat=t.iron)]
    for o in b[:3]:
        K.remesh(o, .010)
        K.displace(o, .008, 8, 2, 4)
    return out + b


@item(yaw=20, pitch=10, fill=.92, glow=.9)
def sigil_black():
    o = [(-.36, -.46), (-.10, -.56), (.14, -.50), (.36, -.42), (.44, -.10), (.40, .26), (.22, .50), (-.04, .56), (-.30, .46), (-.44, .16), (-.45, -.18)]
    b = _prism([(x, y, z) for y in (-.09, .09) for x, z in o], len(o))
    K.remesh(b, .012)
    cut = [S.place(q, (0, -.10, .0)) for q in (S.plate('v', [(-.035, .32), (.035, .32), (.008, -.40), (-.008, -.40)], .07, .009, wobble=.002), S.plate('h', [(-.11, .28), (.11, .28), (.11, .35), (-.11, .35)], .07, .009, wobble=.002))]
    cut += [S.tube('c', [(math.cos(a) * .27, -.10, -.02 + math.sin(a) * .27) for a in np.linspace(a0, a0 + 2.3, 16)], .024, sub=50) for a0 in (1.95, 5.10)]
    cut += [S.tube('d', [(s * .17, -.10, .14), (s * .13, -.10, -.02), (s * .20, -.10, -.18)], [.004, .024, .004], sub=16) for s in (-1, 1)]
    K.boolean(b, cut)
    K.erode(b, .7, .5, 6, 40)
    set_mat(b, t.wax_blk)
    em = S.box('em', (0, .0, 0), (.64, .150, .80), mat=M.ember('sig', '#ff2a10', 1.9, grime_amount=0))
    K.remesh(em, .02)
    ch = [S.chain('ch', [(-.52, -.06, .30), (-.20, -.17, .10), (.16, -.17, -.20), (.50, -.06, -.40)], .085, .016, seed=4, mat=t.iron)]
    return [b, em] + ch


@item(yaw=20, pitch=26, fill=.94)
def gold_pile():
    r = S.rng(11)
    prof = [(.112, 0), (.118, .012), (.112, .026), (.098, .026), (.094, .018), (.001, .018)]
    dome = S.lathe('dm', [(.46, -.03), (.36, .08), (.18, .19), (.001, .24)], 40, .03, 4, mat=t.gold)
    out = [K.displace(K.remesh(dome, .02), .03, 8, 3, 5)]
    for i in range(135):
        a, d = r.uniform(0, 6.28), math.sqrt(r.uniform(0, 1.2)) * .50
        z = max(.0, .27 * (1 - (d / .52) ** 1.6)) + r.uniform(0, .03)
        o = S.lathe('c', prof, 18, .004, i, smooth_profile=False, mat=t.gold if i % 6 else t.silver)
        sl = 28 * min(1, d / .4)
        tl = (r.normal(0, 13) + math.sin(a) * -sl * -1 * -1, r.normal(0, 13) + math.cos(a) * sl, 0)
        out.append(S.place(o, (math.cos(a) * d, math.sin(a) * d, z), tl))
    for i, (x, y, z, rx, rz) in enumerate(((-.12, -.36, .13, 62, 12), (.20, -.28, .22, 48, -26), (.04, -.12, .33, 30, 10), (-.30, -.22, .15, 58, 40))):   # coins that face us show the bell
        o = [S.lathe('c', [(.135, 0), (.142, .015), (.135, .032), (.115, .032), (.110, .020), (.001, .020)], 30, .003, i, smooth_profile=False, mat=t.gold)]
        o.append(S.place(S.plate('b', [(u * .32, v * .32) for u, v in [(-.055, .27), (.055, .27), (.10, .10), (.13, -.08), (.23, -.19), (.23, -.25), (-.23, -.25), (-.23, -.19), (-.13, -.08), (-.10, .10)]], .02, .004, wobble=0, mat=t.gold), (0, 0, .026), (-90, 0, 0)))
        out += [S.place(q, (x, y, z), (rx, 0, rz)) for q in o]
    cup = S.lathe('cup', [(.10, 0), (.095, .02), (.028, .05), (.028, .16), (.10, .21), (.135, .30), (.14, .40)], 36, .003, 3, thick=.016, mat=t.gold)
    out.append(S.place(cup, (.24, .06, .20), (18, 28, 0)))
    return out


@item(yaw=16, pitch=8, fill=.92, glow=.7)
def potion_flask():
    b = S.lathe('b', [(.18, -.56), (.30, -.52), (.375, -.36), (.375, -.16), (.29, .04), (.15, .17), (.105, .26), (.105, .38), (.135, .41), (.135, .45), (.001, .45)], 72, .008, 4, mat=glass('blood', '#1c0202', '#8c0e0a', '#ff4a2c', .75, .05, 2.6, seed=.7, core=.62))
    out = [b]
    ck = S.lathe('ck', [(.095, .40), (.105, .50), (.12, .57), (.001, .58)], 24, .008, 4, mat=t.wood)
    out.append(ham(ck, .010, .006, 9, 4))
    out.append(wax_blob([(0, 0, .55, .135, .135, .055), (0, 0, .46, .13, .13, .05)], .0095, 5, t.wax, drips=[(math.cos(a) * .135, math.sin(a) * .135, .47) for a in (3.6, 4.2, 4.75, 5.4, 6.0, 2.4)], dl=(.08, .26), dr=(.018, .028)))
    for a in np.arange(4) * math.pi / 2 + .5:                             # iron cage
        c, s = math.cos(a), math.sin(a)
        out.append(S.tube('cg', [(c * .13, s * .13, .24), (c * .23, s * .23, .12), (c * .395, s * .395, -.15), (c * .395, s * .395, -.37), (c * .30, s * .30, -.55)], np.tile([1., 1.], (5, 1)), sub=40, section=np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (.050, .026), mat=t.steel_dk))
    out += [ham(oring(r, r, z, .030, h, t.steel_dk, n=60), .009, .003, 9, i) for i, (r, z, h) in enumerate(((.395, -.27, .055), (.135, .23, .06), (.31, -.55, .06)))]
    out += [S.lathe('sg', [(.085, 0), (.08, .025), (.055, .03), (.05, .02), (.001, .02)], 24, .008, 4, loc=(0, -.41, -.27), rot=(90, 0, 0), mat=t.bronze)]
    out += [S.chain('ch', [(-.13, -.06, .24), (-.24, -.12, .12), (-.30, -.20, -.02)], .05, .010, mat=t.bronze)] + bell(.050, .085, (-.305, -.21, -.13), mat=t.bronze, vx=.004, lines=False)
    return out


@item(yaw=0, pitch=10, fill=.80, glow=1.0)
def health_globe():
    o = S.ball('o', (0, 0, 0), .42, seg=72, mat=glass('hp', '#160102', '#8e0c0a', '#ff4a2c', .85, .04, 2.0, seed=3.1, core=.62))
    out = [o]
    th = []
    for i in range(3):                                                   # drops that circle it
        a = i * 2.1 + .6
        d = np.array([math.cos(a), -.35, math.sin(a)])
        th.append(S.tube('dr', [d * .47, d * .50 + np.array([-math.sin(a), 0, math.cos(a)]) * .10, d * .50 + np.array([-math.sin(a), 0, math.cos(a)]) * .24], [.045, .030, .003], seg=12, sub=14, mat=glass(f'd{i}', '#4a0504', '#b01510', '#ff5a38', .8, .05, 6)))
    return out + th


@item(yaw=22, pitch=8, roll=-40, fill=.96)
def key_crypt():
    sk = S.skull('sk', (0, -.02, .30), .40, yaw=0, pitch=0, jaw=False, seed=3, mat=t.steel)
    bow = [sk, oring(.235, .235, 0, .060, .060, t.steel_dk, (0, .03, .31), (90, 0, 0), 60, sq=False)]
    bow += [S.nail('n', np.array([0, .03, .31]) + np.array([math.cos(a), 0, math.sin(a)]) * .40, -np.array([math.cos(a), 0, math.sin(a)]), .18, .045, seed=i, mat=t.steel) for i, a in enumerate((.35, .95, 1.57, 2.19, 2.79))]
    k = key(t.steel_dk, bow, .86, 1.15, 4, .058)
    k.append(S.rope('rp', [(.05, -.06, .02), (.16, -.07, -.10), (.20, -.07, -.28), (.17, -.07, -.40)], .018, 2, mat=t.ox))
    return k


@item(yaw=-26, pitch=22, fill=.93, glow=.4)
def tome_skill():
    W, D, H = .62, .20, .84
    bd = [S.place(S.box('cv', (0, 0, 0), (W, .045, H), mat=t.leather_dk), (0, s * D / 2, 0)) for s in (-1, 1)]
    sp = S.tube('sp', [(-W / 2, 0, -H / 2 + .01), (-W / 2, 0, H / 2 - .01)], [(.055, D / 2 + .022)] * 2, seg=24, sub=20, mat=t.leather_dk)
    out = [ham(o, .012, .007, 6, i, 6, 12) for i, o in enumerate(bd + [sp])]
    pg = S.box('pg', (.0, 0, 0), (W - .05, D - .03, H - .06), mat=t.paper)
    K.remesh(pg, .009)
    S.deform(pg, lambda p, n: p + n * (np.sin(p[:, 1] * 210) * .0035 * (np.abs(n[:, 1]) < .5))[:, None])
    out.append(pg)
    f = -D / 2 - .03
    for z in (-.30, -.10, .12, .31):
        out.append(S.tube('rb', [(-W / 2 - .02, f + .02, z), (-W / 2 - .062, 0, z), (-W / 2 - .02, -f - .02, z)], .020, sub=16, mat=t.leather_dk))
    cs = []
    for sx in (-1, 1):
        for sz in (-1, 1):
            q = S.plate('cn', [(0, 0), (.17, 0), (.15, .045), (.06, .06), (.045, .15), (0, .17)], .030, .008, wobble=.003, seed=sx + 2 * sz, mat=t.bronze)
            q = S.place(q, (0, 0, 0), (0, 0, 0), (-sx, 1, -sz))
            cs.append(S.place(q, (sx * (W / 2 + .008), f, sz * (H / 2 + .008))))
    for o in cs:
        o.data.flip_normals() if False else None
        S._fix(o)
    out += cs
    bl = [(x * .80, z * .80) for x, z in [(-.055, .27), (.055, .27), (.09, .18), (.105, .0), (.14, -.10), (.23, -.19), (.23, -.24), (.05, -.24), (.0, -.31), (-.05, -.24), (-.23, -.24), (-.23, -.19), (-.14, -.10), (-.105, .0), (-.09, .18)]]
    out.append(S.plate('em', bl, .045, .010, wobble=.003, loc=(.0, f - .008, .02), mat=t.brass))
    out.append(S.place(oring(.27, .27, 0, .028, .030, t.brass, n=70), (0, f - .004, .0), (90, 0, 0)))
    for z in (-.22, .22):                                                 # clasps over the fore edge
        out.append(S.tube('cl', [(W / 2 - .16, f - .004, z), (W / 2 + .005, f - .004, z), (W / 2 + .035, 0, z), (W / 2 + .005, D / 2 + .03, z)], np.tile([1., 1.], (4, 1)), sub=30, up=(0, 0, 1), section=np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (.022, .075), mat=t.leather))
        out.append(S.nail('n', (W / 2 - .13, f - .03, z), (0, 1, 0), .05, .034, seed=3, mat=t.bronze))
    out.append(S.cloth('mk', [[(-.10, -.03, -H / 2 + .02), (-.07, -.03, -H / 2 + .02), (-.04, -.03, -H / 2 + .02)], [(-.10, -.06, -H / 2 - .06), (-.07, -.06, -H / 2 - .06), (-.04, -.06, -H / 2 - .06)], [(-.12, -.10, -H / 2 - .16), (-.09, -.10, -H / 2 - .17), (-.06, -.10, -H / 2 - .16)]], res=(10, 30), folds=1, fold_amp=.006, torn=.2, rips=0, thick=.014, seed=3, mat=t.ox))
    out.append(wax_blob([(.18, f - .01, .30, .055, .02, .05)], .008, 3, t.wax_red, drips=[(.17, f - .02, .28), (.20, f - .02, .27)], dl=(.06, .12), dr=(.012, .018)))
    return out


@item(yaw=30, pitch=24, fill=.92)
def chest_small():
    W, D, H = .92, .58, .44
    out = []
    for s in (-1, 1):
        for i in range(3):
            z = -.42 + H * (i + .5) / 3
            out.append(board((-W / 2, s * D / 2, z), (W / 2, s * D / 2, z), H / 3 - .010, .05, (0, s, 0), 10 + i + s, t.woodx, vx=.011))
            out.append(board((s * W / 2, -D / 2, z), (s * W / 2, D / 2, z), H / 3 - .010, .05, (s, 0, 0), 20 + i + s, t.woodx, vx=.011))
    n = 6
    pt = lambda f, g=0: (-(D / 2 + .02 + g) * math.cos(f), .05 + (.29 + g) * math.sin(f) ** .9)
    for i in range(n):
        p, q = np.array(pt(math.pi * i / n + 1e-4)), np.array(pt(math.pi * (i + 1) / n - 1e-4))
        c, L = (p + q) / 2, np.linalg.norm(q - p)
        nr = np.array([-(q - p)[1], (q - p)[0]])
        nr = nr if nr @ c > 0 else -nr
        out.append(board((-W / 2 - .01, c[0], c[1]), (W / 2 + .01, c[0], c[1]), L + .008, .045, (0, nr[0], nr[1]), 40 + i, t.woodx, vx=.011))
    for s in (-1, 1):
        o = [pt(f + 1e-4 * (f == 0) - 1e-4 * (f > 3), -.03) for f in np.linspace(0, math.pi, 15)]
        e = _prism([(s * (W / 2 - .02) + d, y, z) for d in (-.02, .02) for y, z in o], len(o))
        set_mat(e, t.woodx)
        out.append(e)
    sec = np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (.028, .11)
    for x in (-.32, .32):
        out.append(ham(S.tube('st', [(x, -D / 2 - .035, -.43), (x, -D / 2 - .035, -.2), (x, -D / 2 - .035, .0)], np.tile([1., 1.], (3, 1)), sub=24, up=(1, 0, 0), section=sec, mat=t.steel_dk), .010, .003, 9, 3))
        out.append(ham(S.tube('sl', [(x, *pt(f, .03)) for f in np.linspace(.02, math.pi - .02, 15)], np.tile([1., 1.], (15, 1)), sub=40, up=(1, 0, 0), section=sec, mat=t.steel_dk), .010, .003, 9, 4))
        out += [S.nail('n', (x, -D / 2 - .055, z), (0, 1, 0), .05, .030, seed=i, mat=t.bronze) for i, z in enumerate((-.35, -.10))]
        out += [S.nail('n', (x, pt(f, .05)[0], pt(f, .05)[1]), (0, -pt(f)[0], -pt(f)[1]), .05, .030, seed=i, mat=t.bronze) for i, f in enumerate((.5, 1.1, 1.8))]
    for z, h in ((.045, .07), (-.40, .07)):
        out.append(ham(S.box('rm', (0, -D / 2 - .02, z), (W + .05, .06, h), mat=t.steel_dk), .010, .003, 9, 5))
        out += [ham(S.box('rm', (s * (W / 2 + .02), 0, z), (.06, D + .06, h), mat=t.steel_dk), .010, .003, 9, 6) for s in (-1, 1)]
    lk = S.plate('lk', [(x * .62, z * .62) for x, z in [(-.10, .28), (.10, .28), (.15, .10), (.16, -.08), (.24, -.22), (-.24, -.22), (-.16, -.08), (-.15, .10)]], .035, .008, wobble=.002, seed=3, loc=(0, -D / 2 - .065, -.07), mat=t.brass)
    out += [lk, S.tube('kh', [(0, -D / 2 - .09, -.06), (0, -D / 2 - .088, -.12)], [.022, .012], mat=t.void), S.nail('hp', (-.13, -D / 2 - .10, .09), (1, 0, -.06), .27, .034, seed=4, mat=t.iron)]
    out.append(wax_blob([(.12, -.05, .345, .11, .09, .028)], .009, 3, t.wax, drips=[(.08, -.19, .29), (.15, -.21, .28), (.20, -.16, .31)], dl=(.06, .16), dr=(.014, .020)))
    return out


# --- picture ---------------------------------------------------------------------------------------------------------
def area(sc, loc, color, power, size, target=(0, 0, 0)):
    d = bpy.data.lights.new('a', 'AREA')
    d.color, d.energy, d.size = mg.util.lin(color), power, size
    o = bpy.data.objects.new('a', d)
    sc.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


def blur(a, r):
    """Gaussian-like blur along both axes (three box passes)."""
    for _ in range(3):
        for ax in (0, 1):
            k = max(1, int(r))
            q = np.pad(a, [(k + 1, k) if i == ax else (0, 0) for i in range(a.ndim)], mode='edge')
            c = np.cumsum(q, ax)
            n = a.shape[ax]
            hi = np.take(c, np.arange(2 * k + 1, 2 * k + 1 + n), ax)
            lo = np.take(c, np.arange(0, n), ax)
            a = (hi - lo) / (2 * k + 1)
    return a


def shoot(name):
    from mathutils import Matrix
    d = ITEMS[name]
    mg.reset()
    t.c.clear()
    objs = d['fn']()
    for o in objs:
        apply_mods(o)
        if not len(o.data.materials) or any(x is None for x in o.data.materials):
            raise ValueError(f'{name}/{o.name}: no material')
        K.finish(o)
    hi = join(objs, name)
    p = co(hi)
    c, size = (p.min(0) + p.max(0)) / 2, float(np.ptp(p, axis=0).max())
    mg.util.set_attr(hi, 'mg_pos', p - (c[0], c[1], p[:, 2].min()))
    B.vertex_ao(hi, 16, .28 * size, False, 1)
    hi.hide_render = True
    N = SIZE_PX * SS
    sc = V._scene('icon', N, N, 40, transparent=True)
    pr = math.radians(d['pitch'])
    R = Matrix.Rotation(math.radians(d['roll']), 4, 'Y') @ Matrix.Rotation(math.radians(d['yaw']), 4, 'Z')
    q = (p - c) @ np.array(R)[:3, :3].T
    x, y = q[:, 0], q[:, 2] * math.cos(pr) + q[:, 1] * math.sin(pr)
    if d['frame']:
        fx, fz, half = d['frame']
        w = np.array(R)[:3, :3] @ (np.array([fx, c[1], fz]) - c)
        mx, my = w[0], w[2] * math.cos(pr) + w[1] * math.sin(pr)
    else:
        mx, my = (x.max() + x.min()) / 2, (y.max() + y.min()) / 2
        half = max(np.ptp(x), np.ptp(y)) / 2 / d['fill']
    k = 1 / half                                                          # the picture is always 2 units wide, so the lights stay the same
    mid = Vector((mx, my * math.sin(pr), my * math.cos(pr)))              # a point of the picture plane
    T = Matrix.Scale(k, 4) @ Matrix.Translation(-mid) @ R @ Matrix.Translation(-Vector(c))
    ob = bpy.data.objects.new('i', hi.data)
    ob.matrix_world = T
    sc.collection.objects.link(ob)
    V._camera(sc, (0, 0, 0), d['pitch'], 20, ortho=2)
    area(sc, (-1.7, -2.3, 2.6), '#eef0ea', 270, 1.5)                      # key, upper left
    area(sc, (.4, -3.0, -1.7), '#8a7a66', 46, 2.6)                        # what the floor gives back; also the reflection in metal
    area(sc, (2.3, 1.7, 1.2), '#ff9f55', 560, 1.0)                        # warm rim
    area(sc, (-2.4, 1.9, .5), '#86b2c8', 330, 1.0)                        # cold rim
    area(sc, (0, 1.2, 3.0), '#cfd8d8', 120, 1.4)                          # top edge
    V._world(sc, '#4a5358', .55)
    sc.view_settings.exposure = .35
    a = V._render(sc)
    al = a[..., 3:4]
    rgb = a[..., :3].copy()
    # background: one dark plaster wall with a pool of light behind the item
    yy, xx = np.mgrid[0:N, 0:N] / (N - 1) * 2 - 1
    r = np.sqrt((xx * 1.02) ** 2 + (yy + .06) ** 2)
    nz = noise.fbm(np.stack([xx.ravel(), yy.ravel(), xx.ravel() * 0], 1), 2.3, 5, 7).reshape(N, N)
    st = noise.fbm(np.stack([xx.ravel() * 7, yy.ravel() * .7, xx.ravel() * 0], 1), 1.3, 3, 9).reshape(N, N)
    v = np.clip(1.12 - r * .86, 0, 1) ** 1.25 * (1 + nz * .55 + st * .16)
    bg = np.array([.043, .047, .050]) + np.clip(v, 0, 1.4)[..., None] * np.array([.185, .180, .168])
    sh = blur(np.roll(np.roll(al, N // 34, 0), N // 50, 1), N // 40) * .62 + blur(al, N // 90) * .45
    bg = bg * (1 - np.clip(sh, 0, .92))
    out = rgb * al + bg * (1 - al)
    if d['glow']:
        hot = np.clip(rgb * al - .55, 0, 1) * np.clip((rgb.max(2, keepdims=True) - rgb.min(2, keepdims=True)) * 2.2, 0, 1)
        out = 1 - (1 - np.clip(out, 0, 1)) * (1 - np.clip(blur(hot, N // 26) * 1.0 + blur(hot, N // 9) * 1.25, 0, 1) * d['glow'])
    out *= np.clip(1.22 - .34 * r ** 2.2, 0, 1)[..., None]                # the corners always end in the dark
    out = out.reshape(SIZE_PX, SS, SIZE_PX, SS, 3).mean((1, 3))
    soft = blur(out, 1)
    out = np.clip(out + (out - soft) * .42, 0, 1)
    out = np.clip((out - .012) * 1.06, 0, 1)
    save(out, ICONS / f'{name}.webp', 'WEBP')
    al = al.reshape(SIZE_PX, SS, SIZE_PX, SS).mean((1, 3))
    L = out @ (.2126, .7152, .0722)
    log(f'icon {name}: luma item {L[al > .5].mean():.2f} back {L[al < .5].mean():.2f}, cover {al.mean():.2f}, {(ICONS / (name + ".webp")).stat().st_size} bytes')


def save(a, path, kind='PNG'):
    h, w = a.shape[:2]
    im = bpy.data.images.new('out', w, h, alpha=False)
    im.pixels.foreach_set(np.concatenate([a, np.ones((h, w, 1))], 2)[::-1].astype(np.float32).ravel())
    im.filepath_raw, im.file_format = str(path), kind
    pathlib.Path(path).parent.mkdir(parents=True, exist_ok=True)
    im.save(quality=92)
    bpy.data.images.remove(im)


def sheet(out=WORK / 'items.png' if bpy else None, cols=8, zoom=1.5):
    """All icons at 160 px and, below, at the 56 px of the inventory."""
    have = [n for n in NAMES if (ICONS / f'{n}.webp').exists()]
    rd = lambda n: pixels(ICONS / f'{n}.webp')[::-1]
    big = [rd(n) if n in have else np.zeros((SIZE_PX, SIZE_PX, 3)) for n in NAMES]
    pad = lambda q: np.pad(q, ((3, 3), (3, 3), (0, 0)))
    rows = [np.concatenate([pad(q) for q in big[i:i + cols]], 1) for i in range(0, len(big), cols)]
    a = np.concatenate(rows, 0)
    ix = ((np.arange(56) + .5) * SIZE_PX / 56).astype(int)
    sm = [np.pad(blur(q, 1)[ix][:, ix], ((2, 2), (2, 2), (0, 0))) for q in big]
    n2 = a.shape[1] // 60
    s2 = [np.concatenate(sm[i:i + n2] + [np.zeros((60, 60, 3))] * (n2 - len(sm[i:i + n2])), 1) for i in range(0, len(sm), n2)]
    s = np.concatenate(s2, 0)
    a = np.concatenate([a, np.pad(s, ((8, 0), (0, a.shape[1] - s.shape[1]), (0, 0)))], 0)
    save(np.clip(a, 0, 1), out)
    log(f'sheet {out}: {len(have)} of {len(NAMES)}; missing {[n for n in NAMES if n not in have]}')


if __name__ == '__main__' and bpy:
    a = mg.util.args()
    if a == ['sheet']:
        sheet()
    else:
        bad = []
        for n in a:
            try:
                shoot(n)
            except Exception:
                traceback.print_exc()
                bad.append(n)
        if bad:
            raise SystemExit(f'failed: {bad}')
elif __name__ == '__main__':
    BL = ['node', 'scripts/slot.mjs', 'blender', '1', '--max', '240', '--', '/opt/homebrew/bin/blender', '-b', '--factory-startup', '--python-exit-code', '1', '--python', str(HERE / 'props_items.py'), '--']
    todo, bad = sys.argv[1:] or NAMES, 0
    for i in range(0, len(todo), 8):
        bad |= subprocess.run(BL + todo[i:i + 8], cwd=ROOT).returncode
    subprocess.run(BL + ['sheet'], cwd=ROOT)
    sys.exit(1 if bad else 0)
