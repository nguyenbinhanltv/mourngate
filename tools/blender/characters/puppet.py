"""The puppet of the practice yard: a stuffed sack with a head of wax, hung by its yoke in the frame that once held a bell. The wheel for the rope is still on the beam.

node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/puppet.py -- high bake rig
That rebuilds the asset. `-- preview` renders the review sheet. The whole file may not weigh more than 300 KB: one puppet is never worth a second of waiting.
"""
import pathlib
import sys

sys.path[:0] = [str(d) for d in pathlib.Path(__file__).resolve().parents[:2]]
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402

ID = 'puppet'
WORK = mg.ROOT / 'artifacts/art/puppet'
OUT = mg.ROOT / 'public/assets/characters/puppet'
BEAM = 1.47            # height of the axis that everything swings on
YOKE = 1.09            # height of the stave through the shoulders
WHEEL = (.535, .24)     # where the wheel sits on the beam, and its radius


def bones():
    t = {}
    b = lambda name, parent, a, z: R.add_bone(t, name, parent, a, z)
    b('root', None, (0, 0, 0), (0, 0, .12))
    b('hang', 'root', (0, 0, BEAM), (0, 0, YOKE + .1))
    b('chest', 'hang', (0, 0, YOKE), (0, 0, .72))
    b('hips', 'chest', (0, 0, .72), (0, 0, .30))
    b('head', 'hang', (0, 0, YOKE + .03), (0, -.01, YOKE + .29))
    for s, m in (('_L', 1), ('_R', -1)):
        b('hand' + s, 'chest', (.235 * m, 0, YOKE - .03), (.275 * m, -.01, .70))
    return t


def ring(z, rx, ry, n=16, y=0.0, wave=0.0, seed=0):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False) - np.pi / 2
    r = 1 + wave * np.sin(a * 5 + seed)
    return np.stack([np.cos(a) * rx * r, y + np.sin(a) * ry * r, np.full(n, z)], 1)


def frame(wood, iron):
    """Two trestles and the beam. Square timber, worn by the swing of a bell."""
    bar = lambda a, b, w: S.tube('bar', [a, tuple((np.array(a) + b) / 2), b], [w, w * .96, w], seg=8, sub=5, mat=wood)
    parts = [bar((-.54, 0, BEAM), (.54, 0, BEAM), .050)]
    for m in (-1, 1):
        for f in (-1, 1):
            parts.append(bar((.45 * m, .30 * f, .015), (.42 * m, .025 * f, BEAM + .01), .036))
        parts.append(bar((.445 * m, -.27, .17), (.445 * m, .27, .17), .027))
    w = K.fuse(parts, .0105, 'frame')
    K.displace(w, .006, 9, 3, 3, 'ridged', stretch=(.4, .4, .4))
    K.chip(w, 34, (.02, .05), .3, 5)
    S.deform(w, lambda p, n: np.column_stack([p[:, 0], p[:, 1], np.maximum(p[:, 2], 0)]))
    mg.set_mat(w, wood)
    straps = []
    for m in (-1, 1):
        straps.append(S.tube('strap', _hoop((.425 * m, 0, BEAM - .005), (1, 0, 0), .066), [(.018, .006)] * 12, seg=6, sub=18, closed=True, mat=iron))
        straps.append(S.nail('pin', (.505 * m, 0, BEAM + .03), (-m, 0, -.2), .09, .02, seed=3 + m, mat=iron))
    return w, straps


def _hoop(c, axis, r, n=12):
    a = mg.util.unit(np.cross(axis, (0, .1, 1)))
    b = np.cross(mg.util.unit(axis), a)
    w = np.linspace(0, 2 * np.pi, n, endpoint=False)[:, None]
    return np.array(c) + (np.cos(w) * a + np.sin(w) * b) * r


def wheel(wood):
    """A third of the rim is gone, as is the bell."""
    x, r = WHEEL
    w = np.radians(np.linspace(-150, 95, 15))
    rim = [(x, np.sin(a) * r, BEAM + np.cos(a) * r) for a in w]
    parts = [S.tube('rim', rim, [(.016, .024)] * len(rim), seg=6, sub=26, mat=wood)]
    for a in np.radians((-120, -55, 15, 80)):
        parts.append(S.tube('spoke', [(x, 0, BEAM), (x, np.sin(a) * r, BEAM + np.cos(a) * r)], [.016, .013], seg=6, sub=4, mat=wood))
    o = K.fuse(parts, .0068, 'wheel')
    K.chip(o, 12, (.01, .03), .3, 8)
    mg.set_mat(o, wood)
    return o


def sack(cloth):
    """Stuffed, tied in the middle, open and torn below."""
    body = S.cloth('sack', [ring(YOKE + .015, .15, .075), ring(YOKE - .03, .205, .115, wave=.02), ring(.93, .195, .145, wave=.05, seed=1), ring(.80, .15, .118, wave=.06, seed=2), ring(.725, .108, .088),
                            ring(.66, .145, .118, wave=.06, seed=3), ring(.52, .17, .142, wave=.06, seed=4), ring(.37, .155, .13, wave=.08, seed=5), ring(.20, .175, .15, wave=.1, seed=6)],
                   closed=True, res=(110, 84), folds=8, fold_amp=.014, torn=.2, rips=7, holes=2, thick=.018, seed=9, mat=cloth)
    core = S.tube('core', [(0, 0, YOKE), (0, 0, .93), (0, 0, .73), (0, 0, .52), (0, 0, .36)], [.09, .13, .075, .12, .09], seg=14, sub=18, mat=cloth)
    o = K.fuse([body, core], .0092, 'sack')
    K.displace(o, .008, 7, 3, 11, 'ridged', stretch=(.7, .7, 1.6))
    K.displace(o, .012, 4, 3, 12, vector=True)
    mg.set_mat(o, cloth)
    return o


def arm(m, cloth):
    a, b = np.array((.235 * m, 0, YOKE - .01)), np.array((.285 * m, -.01, .70))
    o = S.tube('arm', [a, a * .6 + b * .4 + (.012 * m, 0, 0), a * .2 + b * .8, b, b + (.006 * m, 0, -.07)], [.066, .060, .046, .028, .050], seg=14, sub=20, mat=cloth)
    K.remesh(o, .0085)
    K.displace(o, .007, 9, 3, 30 + m, 'ridged')
    K.displace(o, .009, 5, 2, 33 + m, vector=True)
    mg.set_mat(o, cloth)
    return o


def head(wax):
    """Poured over a bundle of rags and pressed once by two thumbs: that is all the face there is. The rest ran down over the shoulders."""
    c = np.array((0, -.008, YOKE + .165))
    r = S.rng(6)
    lump = [S.ball('h', c, (.098, .108, .128), (6, 0, 4)), S.tube('neck', [c - (0, 0, .07), (0, 0, YOKE + .01)], [.07, .085], seg=14, sub=8),
            S.ball('pool', (0, -.004, YOKE + .025), (.175, .108, .038))]
    starts = []
    for a in np.radians((-78, -40, -8, 24, 62, 118, 160, 205, 250)):
        starts.append((np.sin(a) * .158, -.004 - np.cos(a) * .102, YOKE + .022))
    runs = [S.tube('run', [p, (p[0] * 1.10, p[1] * 1.16, YOKE - .03), (p[0] * 1.12, p[1] * 1.2, YOKE - .04 - ln)], [.026, .020, .013], seg=8, sub=10)
            for p, ln in zip(starts, r.uniform(.04, .17, len(starts)))]
    o = K.fuse(lump + runs, .0078, 'head')
    K.boolean(o, [S.ball('eye', c + (x, -.112, .020), (.026, .030, .019), (0, 0, x * 260)) for x in (-.040, .038)] + [S.ball('mouth', c + (.004, -.108, -.048), (.030, .020, .008), (0, 7, 0))])
    K.remesh(o, .0078)
    K.smooth(o, 3)
    K.displace(o, .005, 9, 3, 41)
    mg.set_mat(o, wax)
    return o


def ropes(rope):
    out = []
    for m in (-1, 1):
        out.append(S.rope('hang', [(.17 * m, 0, BEAM + .01), (.20 * m, 0, (BEAM + YOKE) / 2), (.235 * m, 0, YOKE)], .013))
        out += [S.rope('knot', _hoop((.17 * m, 0, BEAM), (1, 0, 0), .060, 10), .013), S.rope('tie', _hoop((.283 * m, -.01, .705), (0, 0, 1), .036, 8), .011)]
    o = K.fuse(out, .0058, 'ropes')
    mg.set_mat(o, rope)
    belt = [S.rope('belt', np.vstack([ring(.725 + d, .116, .096, 14), ring(.725 + d, .116, .096, 14)[:1]]), .014) for d in (-.012, .016)]
    belt.append(S.rope('tail', [(.03, -.10, .72), (.045, -.135, .64), (.04, -.15, .50)], .012))
    belt = K.fuse(belt, .0058, 'belt')
    mg.set_mat(belt, rope)
    x, r = WHEEL
    pull = S.rope('pull', [(x, -r, BEAM), (x + .004, -r - .012, 1.15), (x, -r - .004, .86), (x + .006, -r - .01, .66)], .012)
    sally = S.tube('sally', [(x, -r - .004, .99), (x, -r - .006, .92), (x, -r - .004, .84)], [.016, .030, .017], seg=8, sub=8)
    p = K.fuse([pull, sally], .0062, 'pull')
    mg.set_mat(p, rope)
    return o, belt, p


def high():
    t = bones()
    P = mg.Parts()
    wood = MT.wood('wood', base='#463830', dark='#271f1a', light='#66543f', edge='#8d7a62', grime_z=(0, .5))
    iron = MT.rusted_iron('iron', detail=2)
    cloth = MT.linen('sackcloth', base='#6a5942', dark='#453828', light='#82705a', tint='#5a4430', edge='#94826a', edge_amount=.3, grime_z=(.15, .62))
    wax = MT.wax('wax', grime_amount=0, streaks=.2)
    rope = MT.linen('rope', base='#6d5e48', dark='#463a2c', light='#8f7f62', grime_amount=.3)
    f, straps = frame(wood, iron)
    P.add('frame', f, 450, bone='root', texel=.8)
    P.add('straps', straps, 110, bone='root', texel=.7)
    P.add('wheel', wheel(wood), 190, bone='root', texel=.8)
    P.add('sack', sack(cloth), 520, bone=['chest', 'hips'], power=4, smooth=3, texel=1.1)
    for s, m in (('_L', 1), ('_R', -1)):
        P.add('arm' + s, arm(m, cloth), 120, bone='hand' + s)
    P.add('head', head(wax), 430, bone=['head', 'chest'], power=6, texel=1.35)
    stave = S.tube('stave', [(-.345, 0, YOKE + .008), (0, 0, YOKE), (.345, 0, YOKE + .004)], [.024, .028, .023], seg=8, sub=8, mat=wood)
    P.add('stave', stave, 60, bone='chest', texel=.8)
    hang, belt, pull = ropes(rope)
    P.add('ropes', hang, 190, bone=['hang', 'hand_L', 'hand_R'], power=8, texel=.8)
    P.add('belt', belt, 140, bone=['chest', 'hips'], power=3, texel=.8)
    P.add('pull', pull, 100, bone='root', texel=.7)
    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P))


def bake():
    B.bake(mg.Parts.load(), ID, WORK, size=512, ao_samples=40, ao_mul=.55, topdown=.2)


def clips():
    """It hangs on its beam like the bell before it, so all of it swings about that axis. A blow twists it too: the swing has to be seen from every side."""
    idle = A.Clip('idle', 4.0, [(0, dict(hang=(1.6, 0, .8), head=(-2, 4, 2))), (.25, dict(hang=(0, 5, 1.2), hips=(1.5, 0, 1))), (.5, dict(hang=(-1.6, 0, -.8), head=(2, -4, -2))), (.75, dict(hang=(0, -5, -1.2), hips=(-1.5, 0, -1)))],
                  loop=True, lag=dict(hips=.25, head=.15, hand_L=.3, hand_R=.35))
    far = dict(hang=(-17, 24, 9), chest=(-7, 6, 3), hips=(-13, 8, 5), head=(20, -14, -9), hand_L=(26, 0, 16), hand_R=(12, 0, 26))
    hit = A.Clip('hit', .6, [(0, {}), (.16, far, 'out3'), (.48, dict(hang=(9, -13, -5), chest=(4, 0, 0), hips=(11, -5, -4), head=(-9, 8, 5), hand_L=(-10, 0, 10), hand_R=(-16, 0, 8))),
                             (.76, dict(hang=(-4, 6, 2), hips=(-6, 2, 2), head=(4, -3, -2), hand_L=(6, 0, 4), hand_R=(4, 0, 5))), (1, {})])
    limp = dict(head=(38, 0, 12), chest=(9, 0, 0), hips=(-6, 0, 0))
    turn = lambda x, y, z: {**limp, 'hang': (x, y, z), 'hips': (-6 - x * 1.5, 0, z * 1.4), 'head': (38 - x, y, 12 + z)}
    stun = A.Clip('stun', 2.0, [(0, turn(6, 0, 0)), (.25, turn(0, 11, 6)), (.5, turn(-6, 0, 0)), (.75, turn(0, -11, -6))], loop=True, lag=dict(hips=.2, head=.2, hand_L=.28, hand_R=.28))
    return [idle, hit, stun]


def rig():
    arm_, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    R.bind(lo, arm_)
    R.sockets(arm_)
    cl = A.write_all(arm_, clips())
    mg.log('ground', A.ground_report(arm_, lo, cl))
    X.character(arm_, lo, OUT / f'{ID}.glb', cl, quality=72)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(mg.util.co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=1.72, max_tris=2600, events_path=OUT / 'anim-events.json')
    mg.log('bytes', (OUT / f'{ID}.glb').stat().st_size)


def preview():
    from votary import on_cpu
    on_cpu()
    V.sheet(OUT / f'{ID}.glb', WORK / 'sheet.png')


if __name__ == '__main__':
    mg.run(dict(high=high, bake=bake, rig=rig, preview=preview), WORK)
