"""Throwaway test asset that proves the toolkit: a gnarled hooded bell-mourner with three clips.

node scripts/slot.mjs blender 2 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/example_figure.py -- [high] [bake] [rig] [preview]
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402

ID = 'mourner'
OUT = mg.ROOT / 'artifacts/art/toolkit'
H = 1.86


def bones():
    t = R.humanoid(H, arm_angle=52, hunch=42, arm_len=1.2, shoulder=0.112)
    hem = R.J(t, 'hips')
    for n, x, y in (('robeF', 0, -.2), ('robeB', 0, .24)):
        R.add_chain(t, n, 'hips', [(x, y * .75, hem[2] - .02), (x, y * 1.1, .62), (x, y * 1.35, .33), (x, y * 1.5, .06)])
    R.add_chain(t, 'mantle', 'chest', [(0, .1, 1.42), (0, .22, 1.18), (0, .28, .94), (0, .31, .72)])
    return t


def ring(c, rx, ry, n=14, front=1.0):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False) - np.pi / 2
    return np.stack([c[0] + np.cos(a) * rx, c[1] + np.sin(a) * ry * np.where(np.sin(a) < 0, front, 1), np.full(n, c[2])], 1)


def high():
    r = S.rng(3)
    t = bones()
    J = lambda b, f=0.0: R.J(t, b, f)
    P = mg.Parts()
    wool = MT.wool('wool', base='#35302a', dark='#1c1916', light='#544a3e', grime='#4a3c2e')
    ox = MT.wool('oxblood', base='#431a17', dark='#251110', light='#5a231e', tint='#2a1a17', edge='#6e4a3e')
    skin, iron, linen = MT.dead_skin('skin'), MT.rusted_iron('iron', detail=2), MT.linen('linen')
    bronze, rope = MT.bronze('bell_bronze', detail=3), MT.linen('rope', base='#6d5e48', dark='#463a2c', light='#8f7f62')
    ember = MT.ember('ember', strength=6)

    # robe: closed cloth from the chest to the ankles, with a torn hem
    hip, ch = J('hips'), J('chest', .55)
    robe = S.cloth('robe', [ring(ch + (0, .02, .02), .2, .17), ring(J('spine', .4) + (0, .02, 0), .2, .17), ring(hip + (0, .02, 0), .215, .185),
                            ring((0, .02, .5), .27, .26), ring((0, .03, .05), .37, .37)], closed=True, res=(150, 60), folds=9, fold_amp=.034, torn=.16, rips=7, holes=3, thick=.02, seed=4, mat=wool)
    K.remesh(robe, .0105)
    K.displace(robe, .006, 9, 4, 5, 'ridged')
    K.displace(robe, .012, 3, 3, 6, vector=True)
    P.add('robe', robe, 1900, bone=['hips', 'spine', 'chest', 'robeF', 'robeB', 'thigh_L', 'thigh_R'], power=3, smooth=3)

    # sleeves and forearms
    for s, m in (('_L', 1), ('_R', -1)):
        sh, el, wr = J('upperarm' + s), J('forearm' + s), J('hand' + s)
        d = mg.util.unit(wr - el)
        arm = S.tube('sleeve', [J('clavicle' + s, .3), sh + (0, .01, .015), sh * .5 + el * .5, el, el + d * .13], [.09, .098, .088, .085, .1], seg=22, sub=26, mat=wool)
        cuff = S.cloth('cuff', [el + _circle(d, .09), el + d * .12 + _circle(d, .105), el + d * .2 + (0, .02, -.06) + _circle(d, .125)],
                       closed=True, res=(70, 22), folds=6, fold_amp=.016, torn=.35, rips=3, thick=.018, seed=8 + m, mat=wool)
        sl = K.fuse([arm, cuff], .0095, 'sleeve' + s)
        K.displace(sl, .006, 7, 3, 20 + m, 'ridged', stretch=(.6, .6, 2))
        K.displace(sl, .01, 4, 2, 22 + m, vector=True)
        P.add('sleeve' + s, sl, 620, bone=['clavicle' + s, 'upperarm' + s, 'forearm' + s, 'chest'], power=5)
        fa = S.tube('fa', [el, el * .5 + wr * .5, wr], [(.043, .05), (.036, .042), (.027, .032)], seg=16, sub=18)
        palm = (-m * .75, 0, -.35)
        hd = S.hand('hand', wr, J('hand' + s, 1) - wr, palm, size=.235, curl=48, spread=13, side=m, thin=.75, seed=5 + m)
        limb = K.fuse([fa, hd], .0052, 'arm' + s)
        K.displace(limb, .004, 22, 3, 30 + m, 'ridged')
        mg.set_mat(limb, skin)
        P.add('arm' + s, limb, 820, texel=1.2)      # automatic (heat) weights
        wrap = [S.tube('w', el + (wr - el) * f + _circle(mg.util.unit(d + r.normal(0, .12, 3)), .045 - .012 * f), [(.011, .006)] * 14, seg=6, sub=26, closed=True, mat=linen) for f in (.42, .56, .7, .86)]
        w = K.fuse(wrap, .0045, 'wrap' + s)
        P.add('wrap' + s, w, 260, bone='forearm' + s)

    # feet: wrapped stumps under the hem
    for s, m in (('_L', 1), ('_R', -1)):
        f = K.fuse([S.tube('f', [J('shin' + s, .6), J('foot' + s) + (0, .02, -.02), J('foot' + s, .8), J('toe' + s, 1) + (0, .01, .01)], [.05, .052, .05, .034], seg=16, sub=20)], .009, 'foot' + s)
        K.displace(f, .009, 16, 3, 40 + m, 'ridged')
        S.deform(f, lambda p, n: np.column_stack([p[:, 0], p[:, 1], np.maximum(p[:, 2], 0)]))
        mg.set_mat(f, linen)
        P.add('foot' + s, f, 260, bone=['foot' + s, 'toe' + s, 'shin' + s])

    # head in a deep hood
    hc = J('head', .45) + (0, -.02, 0)
    face = S.skull('face', hc + (0, -.012, -.035), .23, pitch=12, seed=2)
    K.displace(face, .004, 18, 3, 3, 'ridged')
    mg.set_mat(face, skin)
    P.add('face', face, 620, bone='head', texel=1.3)
    eyes = [S.ball('eye', hc + (x * .031, -.082, -.045), .0125, seg=10, mat=ember) for x in (-1, 1)]
    P.add('eyes', eyes, 80, bone='head', texel=.6)
    hood = K.fuse([S.ball('h', hc + (0, .02, .01), (.142, .165, .172), (-14, 0, 0)), S.tube('peak', [hc + (0, .03, .13), hc + (0, .14, .16), hc + (.015, .235, .07)], [.095, .062, .02]),
                   S.tube('cowl', [hc + (0, .0, -.06), J('neck', .4) + (0, .02, -.02), J('neck') + (0, .02, -.05)], [.135, .15, .18])], .009, 'hood')
    K.displace(hood, .013, 7, 3, 51, 'ridged', stretch=(1, .5, 1))
    K.boolean(hood, [S.ball('cut', hc + (0, -.115, -.035), (.098, .17, .125), (14, 0, 0)), S.ball('cut2', hc + (0, -.03, -.04), (.108, .13, .13))])
    K.remesh(hood, .0085)
    K.smooth(hood, 2)
    K.displace(hood, .012, 4, 3, 52, vector=True)
    mg.set_mat(hood, ox)
    P.add('hood', hood, 1250, bone=['head', 'neck', 'chest'], power=5, texel=1.2)

    # ragged mantle over the hump
    def W(y, z, w, depth, drop=.05, n=13):
        a = np.radians(np.linspace(-105, 105, n))
        return np.stack([w * np.sin(a), y - depth * (1 - np.cos(a)), z - drop * np.sin(a) ** 2], 1)
    man = S.cloth('mantle', [W(-.09, 1.565, .16, .1, .02), W(.075, 1.51, .315, .2), W(.215, 1.26, .385, .24), W(.33, .70, .35, .2, -.05)], res=(120, 60), folds=6, fold_amp=.034, torn=.34, rips=6, holes=4, thick=.02, seed=12, mat=ox)
    K.remesh(man, .0105)
    K.displace(man, .005, 8, 4, 13, 'ridged')
    K.displace(man, .014, 3.5, 2, 14, vector=True)
    P.add('mantle', man, 1150, bone=['chest', 'mantle', 'clavicle_L', 'clavicle_R'], power=4)

    # rope belt, chain and bell, nails driven into the hump
    b0 = J('spine', .15)
    belt = [S.rope('rope', np.vstack([ring(b0 + (0, .02, dz), .225, .2, 18), ring(b0 + (0, .02, dz), .225, .2, 18)[:1]]), .017) for dz in (0, .034)] + \
           [S.rope('tail', [b0 + (.05, -.19, 0), b0 + (.07, -.23, -.12), b0 + (.06, -.24, -.33)], .015)]
    belt = K.fuse(belt, .0058, 'belt')
    mg.set_mat(belt, rope)
    P.add('belt', belt, 760, bone='hips')
    bx = b0 + (-.13, -.2, -.02)
    P.add('chain', S.chain('chain', [bx, bx + (-.01, -.035, -.1), bx + (0, -.045, -.2)], .042, .0075, mat=iron), 500, bone='hips')
    bell = S.lathe('bell', [(.004, 0), (.03, -.004), (.036, -.03), (.042, -.07), (.062, -.1), (.066, -.112)], 28, .003, 2, thick=.008, loc=bx + (0, -.045, -.205), mat=bronze)
    clap = S.tube('clap', [bx + (0, -.045, -.22), bx + (0, -.045, -.33)], [.006, .014], mat=iron)
    P.add('bell', K.finish(bell) and [bell, clap], 420, bone='hips', texel=1.3)
    nails = []
    for x, y, z, ln in ((-.12, .05, 1.52, .24), (.02, .09, 1.51, .3), (.14, .04, 1.53, .2), (-.05, .19, 1.33, .24), (.1, .18, 1.36, .19), (-.2, .05, 1.42, .16)):
        q = np.array([x, y, z])
        d = mg.util.unit(np.array([x * 1.6, .6, .7]))
        nails.append(S.nail('nail', q + d * ln * .8, -d, ln, .021, seed=int(1e3 * abs(x)), mat=iron))
    P.add('nails', nails, 420, bone='chest', texel=1.2)
    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P))


def _circle(d, r, n=14):
    d = mg.util.unit(d)
    a = mg.util.unit(np.cross(d, (0, 1, .1)))
    b = np.cross(d, a)
    w = np.linspace(0, 2 * np.pi, n, endpoint=False)[:, None]
    return (np.cos(w) * a + np.sin(w) * b) * r


def bake():
    B.bake(mg.Parts.load(), ID, OUT, size=1024)


STANCE = dict(upperarm_L=(10, 0, -22), upperarm_R=(16, 0, -20), forearm_L=(38, 0, 0), forearm_R=(46, 0, 0), hand_L=(-12, 0, 0), hand_R=(-8, 0, 0), hips_pos=(0, 0, -.05), chest=(0, 4, 0), head=(-6, 0, 3))


def clips():
    spr = {'*': dict(stiffness=60, damping=8, gravity=.25, inertia=.6), 'robe': dict(stiffness=95, damping=11, gravity=.1, inertia=.4, collide=.17)}
    idle = A.Clip('idle', 3.0, [(0, {}), (.5, dict(hips_pos=(.025, .01, -.062), hips=(0, 0, 2), chest=(3, -3, -1), head=(-3, 9, -4), forearm_R=(54, 0, 0)))], loop=True, base=STANCE,
                  overlap=.12, breathe=(2.2, 2), noise=.8, springs={**spr, '*': {**spr['*'], 'flutter': .06}})
    walk = A.Clip('walk', 1.2, [(0, dict(hips=(4, 7, -2), chest=(4, -9, 3), upperarm_L=(-12, 0, -20), upperarm_R=(34, 0, -16), hips_pos=(-.015, 0, -.075))),
                                (.25, dict(hips=(4, 0, 3), hips_pos=(.03, 0, -.045), chest=(6, 0, -2))),
                                (.5, dict(hips=(4, -7, 2), chest=(4, 9, -3), upperarm_L=(32, 0, -18), upperarm_R=(-8, 0, -20), hips_pos=(.015, 0, -.075))),
                                (.75, dict(hips=(4, 0, -3), hips_pos=(-.03, 0, -.045), chest=(6, 0, 2)))],
                  loop=True, base=STANCE, gait=dict(stride=1.15, lift=.09, duty=.62, width=1.1), overlap=.07, springs=spr)
    up = dict(hips=(-5, -14, 0), chest=(-12, -24, -4), head=(2, 26, 0), upperarm_R=(118, 0, 0, -42), forearm_R=(58, 0, 0), hand_R=(-35, 0, 0), upperarm_L=(34, 0, 4), hips_pos=(-.03, -.07, -.06), foot_L=(.02, .1, 0, 0, 0))
    down = dict(hips=(7, 16, 0), chest=(13, 28, 5), head=(-16, -24, 0), upperarm_R=(66, 0, -8, 34), forearm_R=(12, 0, 0), hand_R=(20, 0, 0), upperarm_L=(-4, 0, 2), hips_pos=(.02, .13, -.12), foot_L=(.03, .3, 0, 0, 8))
    atk = A.Clip('attack1', 1.0, [(0, {}), (.36, up, 'inout'), (.44, {**up, 'chest': (-14, -28, -4), 'upperarm_R': (128, 0, 0, -46), 'foot_L': (.02, .13, .05, 8, 0)}, 'out'),
                                  (.54, down, 'in'), (.66, {**down, 'chest': (16, 32, 6), 'upperarm_R': (48, 0, -12, 44), 'hips_pos': (.02, .14, -.13)}, 'out3'), (1, {}, 'inout')],
                 base=STANCE, overlap=.035, springs=spr,
                 events=[dict(type='sfx_cue', t=.44, id='swing_heavy', socket='Socket_RightHand'), dict(type='hit_start', t=.48), dict(type='hit_end', t=.58), dict(type='cancel_window', t=.7, end=1.0)])
    return [idle, walk, atk]


def rig():
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    R.bind(lo, arm)
    R.sockets(arm)
    cl = A.write_all(arm, clips())
    mg.log('ground', A.ground_report(arm, lo, cl))
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(mg.util.co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=1.85, max_tris=11500, events_path=OUT / 'anim-events.json')


def preview():
    V.sheet(OUT / f'{ID}.glb', OUT / 'sheet.png')


if __name__ == '__main__':
    mg.run(dict(high=high, bake=bake, rig=rig, preview=preview), OUT)
