"""Starved Husk: hunched grave-corpse, overlong arms, bell-rope bindings, a rusty sickle grown into the right hand, embers behind the ribs.

node scripts/slot.mjs blender 2 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/husk.py -- [high] [bake] [rig] [preview]
"""
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smoothstep as sm, unit  # noqa: E402

ID = 'husk'
WORK = mg.ROOT / 'artifacts/art/husk'
OUT = mg.ROOT / 'public/assets/characters/husk'
EMBER = 0.30                       # resting glow; the game multiplies it by up to five while the husk winds up
SX = np.array([1.0, 0, 0])


# --- skeleton --------------------------------------------------------------------------------------------------------
def bones():
    t = R.humanoid(1.76, arm_angle=45, hunch=66, arm_len=1.36, shoulder=.106, hip=.058)
    R.rotate(t, 'neck', 14)
    R.rotate(t, 'head', -16)
    k, h = R.J(t, 'hand_L', .5), R.J(t, 'hand_L')
    d = unit(R.J(t, 'hand_L', 1) - h)
    t['hand_L']['tail'] = tuple(h + d * .12)
    R.add_bone(t, 'fingers_L', 'hand_L', h + d * .12, h + d * .27)
    R.add_chain(t, 'ragF', 'hips', [(0, -.115, .93), (0, -.15, .70), (0, -.165, .47)])
    R.add_chain(t, 'ragB', 'hips', [(0, .125, .95), (0, .165, .68), (0, .185, .42)])
    R.add_chain(t, 'ragL', 'hips', [(.135, .02, .93), (.175, .02, .64)])
    R.add_chain(t, 'ragR', 'hips', [(-.135, .02, .93), (-.175, .02, .64)])
    R.add_chain(t, 'shroud', 'chest', [(.13, -.04, 1.36), (.14, .08, 1.16), (.14, .16, .95), (.14, .19, .72)])
    R.add_chain(t, 'cord', 'spine', [(-.05, .085, 1.14), (-.055, .17, .93), (-.06, .2, .70), (-.06, .21, .46)])
    return t


class Trunk:
    """Curved torso axis: position, up (T), back (B) at u = 0 (pelvis) .. 1 (nape), and the section radii."""
    U = np.array([0, .12, .25, .36, .45, .6, .75, .9, 1.0])
    RX = np.array([.118, .118, .074, .088, .118, .146, .156, .132, .072])
    RY = np.array([.09, .088, .062, .072, .098, .118, .124, .108, .07])

    def __init__(self, t):
        J = lambda b, f=0.0: R.J(t, b, f)
        self.p = S.spline([J('hips'), J('spine'), J('spine', .5), J('chest'), J('chest', .5), J('chest', 1)], 240)
        self.t = unit(np.gradient(self.p, axis=0))
        self.len = np.linalg.norm(np.diff(self.p, axis=0), axis=1).sum()

    def at(self, u):
        i = np.clip(np.asarray(u) * 239, 0, 239)
        f = lambda a: np.stack([np.interp(i, np.arange(240), a[:, k]) for k in range(3)], -1)
        T = unit(f(self.t))
        return f(self.p), T, -np.cross(SX, T)

    def radii(self, u):
        return np.interp(u, self.U, self.RX), np.interp(u, self.U, self.RY)

    def pt(self, u, deg, off=0.0):
        """Point on the trunk: deg 0 = spine, 90 = left flank, 180 = belly."""
        c, _, b = self.at(u)
        rx, ry = self.radii(u)
        a = np.radians(np.asarray(deg, float))
        return c + SX * (np.sin(a) * (rx + off))[..., None] + b * (np.cos(a) * (ry + off))[..., None]

    def locate(self, p):
        """(u, angle from the spine 0..180, signed side) of points."""
        i = np.concatenate([np.argmin(((q[:, None] - self.p[None]) ** 2).sum(-1), 1) for q in np.array_split(p, max(1, len(p) // 4000))])
        u = i / 239
        c, _, b = self.at(u)
        r = p - c
        s, k = r[:, 0], np.einsum('ij,ij->i', r, b)
        return u, np.degrees(np.arctan2(np.abs(s), k)), s


RIBS = (.45, .565, .68, .795, .905)
SLOPE = .15


def bvh(ob):
    ob.data.calc_loop_triangles()
    return BVHTree.FromPolygons([v.co for v in ob.data.vertices], [tuple(t.vertices) for t in ob.data.loop_triangles])


def cast(tree, centre, direction, off, far=.6):
    """Point on the surface seen from outside, lifted by off."""
    d = unit(direction)
    h = tree.ray_cast(Vector(centre + d * far), Vector(-d), far)
    return (np.array(h[0]) if h[0] else centre + d * .1) + d * off


def push_out(ob, tree, gap, reach=.12):
    """Keep cloth outside of a body."""
    p = co(ob)
    for i, q in enumerate(p):
        h = tree.find_nearest(Vector(q), reach)
        if h[0] is not None:
            s = (Vector(q) - h[0]).dot(h[1])
            if s < gap:
                p[i] = np.array(h[0] + h[1] * gap)
    set_co(ob, p)
    return ob


# --- materials -------------------------------------------------------------------------------------------------------
def with_embers(m):
    """Char and glow driven by the point attribute hk_glow (0..1), on top of any smart material."""
    g = MT.G(m.node_tree)
    b = B._principled(m)
    a = g.attr('hk_glow')
    P = g.attr('mg_pos', 1)
    n = g.noise(P, 26, 4, .65)
    h = g.sat(g.mul(a, g.step(n, .3, .66, .3, 1.2)))
    old = b.inputs['Base Color'].links[0].from_socket
    soot = g.mul(g.attr('hk_soot'), g.step(g.noise(P, 13, 4, .65), .28, .6, .55, 1.0))
    c = g.mix(g.mul(soot, .85), old, g.mix(g.step(n, .4, .7), '#1d1512', '#3a201a'))
    g.put(b.inputs['Base Color'], g.mix(g.step(h, .05, .5), c, '#160b07'))
    c = g.mix(g.step(h, .6, 1.0), g.mix(g.step(h, .15, .75), '#000000', '#8c220a'), '#ff8238')
    g.put(b.inputs['Emission Color'], c)
    b.inputs['Emission Strength'].default_value = EMBER
    return m


def mats():
    skin = dict(base='#443e36', dark='#2b2320', light='#574f44', tint='#40291f', tint_amount=.5, edge='#7d735f', edge_amount=.55, dirt='#17100e', pattern_dark=.22, macro=6, grime='#231a15', grime_amount=.6, grime_z=(.05, .75))
    return dict(
        skin=with_embers(MT.dead_skin('skin', **skin)),
        face=MT.dead_skin('face', **{**skin, 'base': '#5c5447', 'light': '#7a705c', 'dark': '#372d28', 'edge': '#9a8e74', 'grime_amount': 0}),
        rope=MT.linen('rope', base='#87724e', dark='#57452e', light='#a68f66', edge='#b39d74', tint='#5d4229', dirt='#2b1e13', grime_amount=.25, detail=2),
        rag=MT.linen('rag', base='#3b3129', dark='#211a16', light='#54463a', edge='#66574a', tint='#3f1f1a', tint_amount=.5, grime='#1c1511', dirt='#120d0a'),
        shroud=MT.linen('shroud', base='#5a5244', dark='#36302a', light='#766c5a', edge='#857a66', tint='#4a2b22', tint_amount=.5, dirt='#1d1610', grime_amount=.6, grime='#2a1f18', grime_z=(.7, 1.15)),
        iron=MT.rusted_iron('iron', detail=2.5, grime_amount=0, edge='#8f8375', edge_amount=.7, base='#4d2c20', light='#74402a'),
        nail=MT.rusted_iron('nail', detail=3, grime_amount=0, base='#33292a', edge='#8a8178'),
        hair=MT.leather('hair', base='#1f1a17', dark='#120f0d', light='#38302a', edge='#4a4038', edge_amount=.3, scratches=0),
    )


# --- high poly -------------------------------------------------------------------------------------------------------
def trunk_mesh(t, tr, skin):
    J = lambda b, f=0.0: R.J(t, b, f)
    u = np.linspace(0, 1, 22)
    c, _, _ = tr.at(u)
    rx, ry = tr.radii(u)
    ob = [S.tube('hull', c, np.stack([rx - .008, ry - .008], 1), seg=40, sub=60)]
    a = np.linspace(4, 158, 16)
    for i, ui in enumerate(RIBS):
        for m in (-1, 1):
            end = (118, 140, 158, 158, 150)[i]
            q = a[a <= end]
            uu = ui - SLOPE * (1 - np.cos(np.radians(q))) / 2 + .012 * np.sin(q / 23 + i * 2 + m)
            ob.append(S.tube('rib', tr.pt(uu, q * m, .007), np.interp(q, [0, 60, 160], [.017, .0195, .014]), seg=8, sub=30))
    for i, ui in enumerate(np.linspace(.1, .985, 11)):                # vertebrae: a saw-tooth crest from the sacrum to the nape
        cc, T, b = tr.at(ui)
        r = tr.radii(ui)[1]
        w = math.sin(math.pi * min(1, .1 + ui * .85))
        k = .020 + .009 * w
        x = SX * (.004 * (-1) ** i)
        ob.append(S.tube('vert', [cc + b * (r - .02) + x, cc + b * (r + .010) - T * .006, cc + b * (r + .024 + .020 * w) - T * (.02 + .012 * w)], [k * 1.1, k * .9, k * .5], seg=10, sub=8))
    for m in (-1, 1):
        lean = .012 if m > 0 else 0
        ob += [S.tube('scap', [tr.pt(.95, 38 * m, .012), tr.pt(.84, 50 * m, .026 + lean), tr.pt(.69, 40 * m, .02 + lean)], [(.03, .016), (.05, .017), (.02, .012)], seg=12, sub=12, up=tr.at(.8)[2])]
        sh = J('upperarm' + ('_L' if m > 0 else '_R'))
        ob += [S.tube('spinescap', [tr.pt(.80, 14 * m, .012), tr.pt(.90, 48 * m, .035), sh + (0, .02, .03)], [.014, .02, .026], seg=8, sub=12),
               S.tube('clav', [tr.pt(.93, 168 * m, .004), tr.pt(.96, 120 * m, .012), sh + (0, -.02, .02)], [.014, .014, .022], seg=8, sub=12),
               S.tube('yoke', [tr.pt(.86, 60 * m, -.05), sh], [.07, .05], seg=14, sub=8),
               S.tube('pec', [tr.pt(.74, 140 * m, -.012), tr.pt(.86, 115 * m, 0), sh + (0, -.03, -.01)], [(.03, .014), (.035, .02), (.03, .02)], seg=10, sub=10),
               S.tube('ilium', [tr.pt(.1, 18 * m, .004), tr.pt(.19, 70 * m, .024), tr.pt(.12, 125 * m, .02)], [.022, .021, .018], seg=10, sub=12)]
        ob.append(S.ball('hipj', J('thigh' + ('_L' if m > 0 else '_R')) + (0, 0, .02), (.07, .075, .085)))
    nk = J('neck')
    ob.append(S.tube('neck', [tr.at(.95)[0], nk, J('neck', 1), J('head', .2)], [.06, .046, .04, .045], seg=16, sub=16))
    for m in (-1, 1):
        ob.append(S.tube('sinew', [tr.pt(.93, 160 * m, .0), J('neck', .5) + (.035 * m, -.01, -.02), J('head', .22) + (.045 * m, .02, 0)], [.012, .011, .012], seg=8, sub=12))
        ob.append(S.tube('trap', [tr.pt(.9, 34 * m, .012), J('neck', .45) + (.022 * m, .03, .022), J('head', .3) + (.03 * m, .06, 0)], [.02, .015, .014], seg=8, sub=12))
    o = K.fuse(ob, .0066, 'trunk', smooth_it=2)
    # skin sinks between the ribs and burns through on the flanks and beside the spine
    p = co(o)
    uu, deg, s = tr.locate(p)
    ue = uu + SLOPE * (1 - np.cos(np.radians(deg))) / 2
    d = np.min(np.abs(ue[:, None] - np.array(RIBS)[None]), 1) * tr.len
    reg = sm(.43, .47, ue) * (1 - sm(.86, .90, ue)) * sm(14, 26, deg) * (1 - sm(118, 142, deg))
    cc, _, b = tr.at(uu)
    rx, ry = tr.radii(uu)
    rel = p - cc
    out = np.sqrt((rel[:, 0] / rx) ** 2 + (np.einsum('ij,ij->i', rel, b) / ry) ** 2)
    reg *= 1 - sm(1.12, 1.24, out)
    patch = sm(-.16, .10, noise.fbm(p, 9, 3, 5) + .08 * np.sign(-s)) * sm(-.42, -.18, noise.fbm(p, 34, 2, 8))
    gap = sm(.016, .027, d)
    glow = gap * reg * patch
    set_co(o, p - normals(o) * (gap * reg * .006 + glow * .017)[:, None])
    set_attr(o, 'hk_glow', K.smooth_field(o, glow, 1, .5))
    mg.set_mat(o, skin)
    keep = lambda P, N: 1 - .8 * get_attr(o, 'hk_glow')
    K.displace(o, .0032, 20, 3, 6, 'ridged', keep, stretch=(1, .6, .6))
    K.displace(o, .006, 5, 2, 7, vector=True)
    return o


def limb_arm(t, sfx, m, skin, rope):
    J = lambda b, f=0.0: R.J(t, b, f)
    sh, el, wr, hd = J('upperarm' + sfx), J('forearm' + sfx), J('hand' + sfx), J('hand' + sfx, 1)
    d1, d2 = unit(el - sh), unit(wr - el)
    F = np.array([0, -1.0, 0])
    ob = [S.ball('delt', sh + d1 * .012 + (0, .004, .004), (.056, .054, .058)),
          S.tube('hum', [sh, sh + d1 * .12 + F * .004, el - d1 * .06, el], [.054, .042, .036, .042], seg=14, sub=20),
          S.tube('bic', [sh + d1 * .07 + F * .016, sh + d1 * .17 + F * .024, el - d1 * .04 + F * .012], [.023, .029, .014], seg=10, sub=12),
          S.tube('tri', [sh + d1 * .04 - F * .02, sh + d1 * .15 - F * .022, el - F * .02], [.022, .022, .014], seg=10, sub=12),
          S.ball('elb', el - F * .012, (.043, .046, .043)), S.tube('ole', [el - F * .02, el - F * .055 - d1 * .004, el - F * .085 + d1 * .012], [.03, .021, .007], seg=10),
          S.tube('rad', [el + F * .016, el + d2 * .1 + F * .026, wr - d2 * .07 + F * .014, wr + F * .01], [.031, .034, .021, .023], seg=10, sub=16),
          S.tube('uln', [el - F * .018, el + d2 * .11 - F * .016, wr - d2 * .07 - F * .012, wr - F * .014], [.03, .028, .019, .023], seg=10, sub=16)]
    palm = np.array([-m * .707, 0, -.707])
    if m > 0:                                                         # the free hand: a long open claw
        hand = S.hand('hand', wr, hd - wr, palm + (0, -.25, 0), size=.29, curl=34, spread=13, side=1, thin=.95, seed=9)
    else:
        hand = S.hand('hand', wr, hd - wr, palm, size=.23, curl=93, spread=2, side=-1, thin=1.1, seed=4)
    ob.append(hand)
    if m < 0:                                                         # flesh has grown over the handle
        g, X_, Z_ = grip_frame(t)
        n = np.cross(Z_, X_)
        for i, (z, ph) in enumerate(((.055, .5), (.03, 2.2), (.075, 3.8), (-.05, 1.2), (-.07, 4.4))):
            a = np.linspace(ph, ph + 2.6, 5)
            r = .02
            q = [g + Z_ * (z + .013 * k * (1 if z > 0 else -1)) + X_ * math.cos(w) * r + n * math.sin(w) * r for k, w in enumerate(a)]
            ob.append(S.tube('graft', q, [.017, .014, .011, .009, .006], seg=8, sub=12))
        ob.append(S.tube('stump', [wr + unit(hd - wr) * .05, g + Z_ * .03, g + Z_ * .085], [.034, .036, .02], seg=10, sub=10))
    o = K.fuse(ob, .0052, 'arm' + sfx)
    K.displace(o, .0035, 26, 3, 30 + m, 'ridged', stretch=(.5, 1.2, .5))
    K.displace(o, .006, 7, 2, 40 + m, vector=True)
    s = ((co(o) - el) @ d2) / np.linalg.norm(wr - el)
    set_attr(o, 'hk_soot', sm(.1, 1.05, s) if m > 0 else sm(-.2, .8, s))
    mg.set_mat(o, skin)
    # rope wound round the left forearm, a last turn above the right elbow
    a = np.linspace(0, 2 * np.pi * (4 if m > 0 else 2), 60 if m > 0 else 30)
    o_, e_, r0, r1, k = (el, d2, .054, .044, wr - el) if m > 0 else (sh, d1, .05, .05, el - sh)
    f = np.linspace(.22, .62, len(a)) if m > 0 else np.linspace(.48, .66, len(a))
    x_, y_ = unit(np.cross(e_, F)), F
    q = o_ + np.outer(f, k) + np.outer(np.cos(a) * np.linspace(r0, r1, len(a)), x_) + np.outer(np.sin(a) * np.linspace(r0, r1, len(a)) * 1.12, y_)
    return [o, S.rope('wound', q, .0135, 3, pitch=6, seg=7, mat=rope)]


def limb_leg(t, sfx, m, skin):
    J = lambda b, f=0.0: R.J(t, b, f)
    hp, kn, an, bl, to = J('thigh' + sfx), J('shin' + sfx), J('foot' + sfx), J('foot' + sfx, 1), J('toe' + sfx, 1)
    F = np.array([0, -1.0, 0])
    d = unit(an - kn)
    ob = [S.tube('fem', [hp + (0, 0, -.01), hp * .5 + kn * .5 + F * .012, kn + (0, 0, .06), kn], [.066, .05, .038, .042], seg=16, sub=20),
          S.tube('ham', [hp + (.01 * m, .03, -.05), hp * .5 + kn * .5 - F * .03, kn - F * .026], [.034, .03, .016], seg=10, sub=12),
          S.ball('kneecap', kn + F * .026, (.034, .028, .04)), S.ball('knee', kn, (.045, .045, .046)),
          S.tube('tib', [kn, kn + d * .13 + F * .014, an + F * .004], [.036, .03, .024], seg=12, sub=18),
          S.tube('calf', [kn - F * .024, kn + d * .12 - F * .026, an - d * .08 - F * .02, an - F * .022], [.024, .032, .015, .014], seg=10, sub=14),
          S.ball('mal', an, (.036, .031, .029)), S.ball('heel', an - F * .035 + (0, 0, -.045), (.028, .036, .03)),
          S.tube('foot', [an + F * .01 + (0, 0, -.012), an * .4 + bl * .6 + (0, 0, .016), bl + (0, 0, .002)], [(.03, .032), (.036, .026), (.043, .018)], seg=12, sub=12)]
    for i, x in enumerate((-.03, -.009, .011, .029)):
        k = 1.25 if (i == 0) else 1
        ob.append(S.tube('toe', [bl + (x * m, .012, .002), bl + (x * 1.2 * m, -.036, .010), to + (x * 1.4 * m, .004 + abs(x) * .5, -.006)], np.array([.015, .014, .009]) * k, seg=8, sub=10))
    o = K.fuse(ob, .0062, 'leg' + sfx)
    K.displace(o, .0035, 22, 3, 50 + m, 'ridged', stretch=(1.2, 1.2, .5))
    K.displace(o, .007, 6, 2, 60 + m, vector=True)
    S.deform(o, lambda p, n: np.column_stack([p[:, 0], p[:, 1], np.maximum(p[:, 2], 0)]))
    return mg.set_mat(o, skin)


def grip_frame(t):
    """Middle of the right fist, cutting edge (local X), handle direction (local Z) in the rest pose."""
    w, e = R.J(t, 'hand_R'), R.J(t, 'hand_R', 1)
    d = unit(e - w)
    n = np.array([.707, 0, -.707])
    z = unit(np.array([0, -1.0, 0]) + d * .22 - n * .06)
    x = unit(d - z * np.dot(d, z))
    return w + d * .108 + n * .03, x, z


def sickle(t, iron, wood):
    path = S.spline([(0, .10), (-.052, .17), (-.092, .265), (-.082, .37), (-.012, .455), (.092, .478), (.195, .435), (.272, .345)], 40)
    w = np.interp(np.linspace(0, 1, 40), [0, .12, .35, .6, .85, 1], [.018, .030, .043, .044, .027, .002])
    T = unit(np.gradient(path, axis=0))
    N = np.stack([-T[:, 1], T[:, 0]], 1)                               # towards the outside of the crescent
    outline = np.vstack([path + N * w[:, None], (path - N * w[:, None])[::-1]])
    blade = S.plate('blade', outline, .02, voxel=.0055, bevel=.002, wobble=.004, seed=3, mat=iron)
    kd = KDTree(40)
    for i, q in enumerate(path):
        kd.insert((q[0], 0, q[1]), i)
    kd.balance()

    def edge(p, n):
        i = np.array([kd.find((x, 0, z))[1] for x, _, z in p])
        s = np.einsum('ij,ij->i', p[:, [0, 2]] - path[i], N[i]) / np.maximum(w[i], .004)
        p[:, 1] *= np.interp(s, [-1, -.2, .5, 1], [.15, .8, 1.25, 1.0])
        return p
    S.deform(blade, edge)
    K.chip(blade, 26, (.012, .032), .5, 5, lambda p, n: (p[:, 2] > .15).astype(float))
    K.displace(blade, .0025, 30, 3, 8, 'pits')
    tang = K.fuse([S.tube('tang', [(0, 0, .02), (-.004, 0, .1), (-.03, 0, .15)], [.021, .02, .012], seg=10), S.ball('collar', (0, 0, .088), (.03, .027, .017))], .005, 'tang', mat=iron)
    grip = S.tube('grip', [(.012, 0, -.15), (.002, 0, -.08), (0, 0, 0), (0, 0, .08)], [.024, .018, .017, .018], seg=12, sub=20, mat=wood)
    K.remesh(grip, .005)
    K.displace(grip, .004, 25, 3, 4, 'ridged', stretch=(1, 1, .3))
    g, x, z = grip_frame(t)
    M = np.stack([x, np.cross(z, x), z], 1)
    out = [blade, tang, grip]
    for o in out:
        S.deform(o, lambda p, n: p @ M.T + g)
    return out


def head_mesh(t, mat):
    J = lambda b, f=0.0: R.J(t, b, f)
    c = J('head', .5) + (0, -.035, .0)
    sk = S.skull('sk', c, .245, pitch=-4, jaw=False, seed=2)
    j = c + (0, .0, -.028)
    ob = [sk, S.tube('jaw', [j + (.057, .0, -.045), j + (.05, -.045, -.118), j + (0, -.088, -.142), j + (-.047, -.045, -.122), j + (-.057, .0, -.05)], [.015, .017, .02, .017, .015], seg=10, sub=24)]
    for m in (-1, 1):
        ob += [S.tube('cheek', [c + (.053 * m, -.052, -.042), c + (.05 * m, -.045, -.09), c + (.043 * m, -.055, -.142)], [(.011, .02), (.006, .02), (.01, .018)], seg=8, sub=12),
               S.ball('ear', c + (.078 * m, .02, -.028), (.01, .02, .03), (0, 0, 18 * m))]
    ob += [S.ball('occ', c + (0, .06, .0), (.075, .07, .07)), S.tube('nape', [c + (0, .065, -.03), J('neck', .7)], [.05, .042], seg=12, sub=8),
           S.tube('tongue', [c + (0, .0, -.12), c + (.01, -.05, -.135)], [.022, .015], seg=8)]
    for x in (-.021, -.007, .008, .022):                              # a few teeth that survive at this distance
        ob.append(S.tube('tooth', [c + (x, -.098 + abs(x) * .5, -.085), c + (x * 1.1, -.1 + abs(x) * .5, -.112)], [.0066, .004], seg=6, sub=5))
    o = K.fuse(ob, .0045, 'head')
    K.displace(o, .0035, 20, 3, 3, 'ridged')
    K.displace(o, .008, 6, 2, 4, vector=True)
    return mg.set_mat(o, mat), c


def ring(c, rx, ry, n=16, z=None):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False) - np.pi / 2
    dz = np.zeros(n) if z is None else np.interp(np.degrees(a) % 360, [0, 90, 180, 270, 360], (*z, z[0]))     # left, back, right, front
    return np.stack([c[0] + np.cos(a) * rx, c[1] + np.sin(a) * ry, c[2] + dz], 1)


def loop_rope(name, pts, r, sub, mat, seg=5, closed=True):
    """High rope and its hand-made low tube."""
    q = np.asarray(pts, float)
    hi = S.rope(name, np.vstack([q, q[:1]]) if closed else q, r, 3, pitch=5.5, seg=8, mat=mat)
    lo = S.tube(name + '_lo', q, r * .98, seg=seg, sub=sub, closed=closed)
    if not closed:
        lo = S.tube(name + '_lo2', q, r * .98, seg=seg, sub=sub, section=[(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * np.pi, seg, endpoint=False)])
        mg.util.remove(bpy.data.objects[name + '_lo'])
    bm = bmesh.new()                                                   # B.bake wants triangles from hand-made lows
    bm.from_mesh(lo.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(lo.data)
    bm.free()
    return hi, lo


def high():
    t = bones()
    tr = Trunk(t)
    J = lambda b, f=0.0: R.J(t, b, f)
    M = mats()
    P = mg.Parts()
    r = S.rng(11)

    trunk = trunk_mesh(t, tr, M['skin'])
    P.add('trunk', trunk, 1200, texel=1.15)
    TB = bvh(trunk)
    for sfx, m in (('_L', 1), ('_R', -1)):
        P.add('arm' + sfx, limb_arm(t, sfx, m, M['skin'], M['rope']), 670 if m > 0 else 480, voxel=.0062)
        P.add('leg' + sfx, limb_leg(t, sfx, m, M['skin']), 310, texel=.85)
    P.add('sickle', sickle(t, M['iron'], M['rope']), 250, bone='hand_R', texel=1.2)
    head, hc = head_mesh(t, M['face'])
    P.add('head', head, 590, bone=['head', 'neck'], power=6, texel=1.35)
    HB = bvh(head)

    # bell rope: across the ribs, round the waist, under the jaw and over the skull, round the throat
    a = np.arange(0, 360, 20.0)
    on = lambda u, deg, off: np.array([cast(TB, tr.at(x)[0], tr.pt(x, y) - tr.at(x)[0], off) for x, y in zip(u, deg)])
    loops = [('ropeA', on(.70 + .16 * np.sin(np.radians(a + 20)), a, .013), .022, 14),
             ('ropeB', on(.60 + .13 * np.cos(np.radians(a + 60)), a, .013), .021, 14)]
    b = np.arange(0, 360, 24.0)
    loops.append(('ropeJ', np.array([cast(HB, hc + (0, -.035, -.03), np.array([math.sin(q), -.10 * math.cos(q) - .06, math.cos(q)]), .007) for q in np.radians(b)]), .0145, 13))
    n0, n1 = J('neck', .15), J('neck', .62)
    nd, nx = unit(n1 - n0), SX
    ny = np.cross(nd, nx)
    loops.append(('ropeN', np.array([J('neck', .3) + (nx * math.cos(q) * .066 + ny * math.sin(q) * .062) + nd * .02 * math.sin(q * 1) for q in np.radians(b)]), .019, 11))
    for name, pts, rr, sub in loops:
        hi, lo = loop_rope(name, pts, rr, sub, M['rope'], seg=4)
        P.add(name, hi, 0, low=lo, bone={'ropeJ': 'head', 'ropeN': 'neck'}.get(name, ['chest', 'spine']))
    # the cut end of the bell rope hangs from a knot behind the ribs
    k0 = J('cord_1')
    knot = K.fuse([S.tube('k', k0 + np.array(q) * .034, .02, seg=8, sub=16, closed=True) for q in ([(1, 0, .3), (0, .6, 1), (-1, .2, 0), (0, .8, -1)], [(.6, .3, 1), (-.7, .5, .6), (-.6, .4, -.8), (.8, .4, -.7)])], .006, 'knot', mat=M['rope'])
    K.displace(knot, .004, 40, 2, 3, 'ridged')
    cord = [k0, J('cord_2') + (.012, 0, 0), J('cord_3') + (-.012, 0, 0), J('cord_3', 1)]
    hi, lo = loop_rope('cord', cord, .018, 9, M['rope'], seg=4, closed=False)
    end = J('cord_3', 1)
    fr = K.fuse([S.tube('f', [end + (0, 0, .04), end + (*r.normal(0, .018, 2), -.03), end + (*r.normal(0, .035, 2), -.10)], [.013, .011, .004], seg=6, sub=8) for _ in range(5)], .006, 'fray', mat=M['rope'])
    P.add('cord', hi, 0, low=lo, bone=['spine', 'cord'], power=5)
    P.add('knot', knot, 60, bone=['spine', 'chest'])
    P.add('fray', fr, 44, bone='cord_3')

    # grave rags knotted at the hips
    def panel(name, mid, half, rows, tris, bones, seed, folds, torn=.3, rips=3):
        """Hanging rag: rows of (z, radius x, radius y, share of the width, shift), `mid` / `half` angles from the spine."""
        curves = []
        for z, rx, ry, w, dx in rows:
            q = np.radians(np.linspace(mid - half * w, mid + half * w, 13))
            curves.append(np.stack([np.sin(q) * rx + dx, .015 + np.cos(q) * ry, z + .012 * np.sin(q * 3 + seed)], 1))
        c = S.cloth(name, curves, res=(int(half * 1.3) + 20, 70), folds=folds, fold_amp=.026, fold_top=.3, torn=torn, rips=rips, holes=3, thick=.017, seed=seed, mat=M['rag'])
        K.remesh(c, .0092)
        K.displace(c, .005, 10, 4, seed, 'ridged')
        K.displace(c, .013, 4, 3, seed + 1, vector=True)
        push_out(c, TB, .006, .06)
        P.add(name, c, tris, bone=['hips'] + bones, power=3, smooth=3, texel=.9)
    panel('ragBack', 4, 78, [(1.0, .112, .115, 1, 0), (.90, .165, .165, 1, 0), (.68, .19, .20, .92, -.01), (.44, .20, .235, .8, -.02), (.24, .20, .25, .62, -.03)], 340, ['ragB', 'ragL', 'ragR'], 22, 5, .42, 4)
    panel('ragFront', 176, 46, [(.99, .112, .105, 1, 0), (.90, .160, .150, 1, 0), (.68, .175, .19, .85, .01), (.36, .18, .215, .62, .025)], 220, ['ragF'], 25, 3, .34, 2)
    panel('ragHipL', 102, 42, [(.985, .125, .11, 1, 0), (.88, .180, .165, 1, 0), (.60, .215, .19, .75, .01)], 130, ['ragL', 'thigh_L'], 28, 2, .4, 2)
    panel('ragHipR', -100, 34, [(.985, .125, .11, 1, 0), (.90, .180, .165, 1, 0), (.72, .21, .19, .8, -.01)], 110, ['ragR', 'thigh_R'], 31, 2, .35, 1)
    W = on(.205 + .02 * np.sin(np.radians(a * 1.0)), a, .016)
    hi, lo = loop_rope('belt', W, .025, 14, M['rope'], seg=4)
    P.add('belt', hi, 0, low=lo, bone=['hips', 'spine'], power=4)

    # what is left of a burial shroud, nailed to the left shoulder
    row = lambda q0, q1, sag, n=9: np.array([np.array(q0) * (1 - f) + np.array(q1) * f + (0, 0, sag * math.sin(math.pi * f)) for f in np.linspace(0, 1, n)])
    sh = S.cloth('shroud', [row((.045, -.36, 1.10), (.20, -.33, 1.08), .01), row((.035, -.34, 1.30), (.25, -.30, 1.24), .03), row((.045, -.21, 1.46), (.27, -.21, 1.34), .05),
                            row((.045, -.07, 1.42), (.265, -.07, 1.26), .05), row((.05, .06, 1.27), (.24, .05, 1.13), .04), row((.055, .14, 1.04), (.225, .15, .96), .02), row((.05, .18, .76), (.21, .2, .70), 0)],
                 res=(56, 84), folds=3, fold_amp=.022, fold_top=.45, torn=.24, rips=4, holes=4, thick=.017, seed=31, mat=M['shroud'])
    K.remesh(sh, .0092)
    AB = bvh(next(p['high'] for p in P if p['name'] == 'arm_L'))
    for _ in range(2):
        push_out(sh, TB, .012)
        push_out(sh, AB, .010, .05)
        K.smooth(sh, 2)
    K.displace(sh, .005, 9, 4, 33, 'ridged')
    K.displace(sh, .010, 4, 2, 34, vector=True)
    P.add('shroud', sh, 380, bone=['chest', 'clavicle_L', 'shroud'], power=4)

    nails = []
    for i, (u, deg, ln, tilt) in enumerate(((.93, 30, .25, (.1, .1, .35)), (.80, 44, .21, (.35, .2, .1)), (.73, 16, .17, (-.1, .5, 0)), (.86, -40, .19, (-.35, .1, .15)))):
        q = cast(TB, tr.at(u)[0], tr.pt(u, deg) - tr.at(u)[0], 0)
        d = unit(unit(tr.pt(u, deg) - tr.at(u)[0]) + np.array(tilt))
        nails.append(S.nail('nail', q + d * ln * .66, -d, ln, .026, seed=i, mat=M['nail']))
    P.add('nails', nails, 150, bone=['chest'], texel=1.1)

    # lank hair, all to one side
    st = []
    for i, (x, y, L, dx) in enumerate(((.05, .06, .20, .02), (.075, .03, .24, .012), (.082, -.012, .19, 0), (.0, .092, .19, .015), (-.045, .075, .17, -.01), (-.078, .03, .12, -.004))):
        top = cast(HB, hc, np.array([x * .7, y * .7, .055]), .002)
        mid = cast(HB, hc, np.array([x, y, .0]), .011)
        st.append(S.tube('lock', [top, mid, mid + (dx, .012, -L * .55), mid + (dx * 1.5, -.002, -L)], [(.02, .008), (.026, .011), (.016, .009), (.004, .003)], seg=8, sub=18, mat=M['hair']))
    hair = K.fuse(st, .0048, 'hair')
    K.displace(hair, .004, 34, 3, 9, 'ridged', stretch=(1.6, 1.6, .25))
    P.add('hair', hair, 170, bone=['head', 'neck'], power=5)

    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] or mg.util.tri_count(p['low']) for p in P))


def bake():
    B.bake(mg.Parts.load(), ID, WORK, size=1024, ao_samples=40, ao_mul=.6, topdown=.2)


# --- animation -------------------------------------------------------------------------------------------------------
STANCE = dict(hips_pos=(0, -.07, -.10), hips=(6, 0, 0), spine=(5, 0, 2), chest=(4, -5, 0), neck=(8, 0, 0), head=(-6, 6, 5),
              upperarm_L=(16, 0, -24), forearm_L=(34, 0, 0), hand_L=(8, 0, 0), fingers_L=(8, 0, 0),
              upperarm_R=(4, 0, -14), forearm_R=(28, 0, 0), hand_R=(-4, 0, 0),
              foot_L=(.06, .12, 0, 0, 10), foot_R=(-.06, -.10, 0, 0, 16))
CLOTH = {'*': dict(stiffness=70, damping=9, gravity=.3, inertia=.6, floor=.03), 'rag': dict(stiffness=80, damping=9, gravity=.35, inertia=.5, collide=.09, floor=.03),
         'cord': dict(stiffness=45, damping=5.5, gravity=.55, inertia=.8, floor=.03), 'shroud': dict(stiffness=85, damping=9, gravity=.06, inertia=.5, floor=.03)}
FIST = dict(type='sfx_cue', socket='Socket_RightHand')


def mix(a, b, f):
    """Pose between a and b; bones that one of them does not name stand as in the stance."""
    out = {}
    for k in {**a, **b}:
        d = STANCE.get(k, 1.0 if k == 'leg_ik' else (0, 0, 0))
        x, y = np.atleast_1d(np.asarray(a.get(k, d), float)), np.atleast_1d(np.asarray(b.get(k, d), float))
        n = max(len(x), len(y))
        v = np.pad(x, (0, n - len(x))) * (1 - f) + np.pad(y, (0, n - len(y))) * f
        out[k] = float(v[0]) if n == 1 else tuple(v)
    return out


def ev(kind, t, **k):
    return dict(type=kind, t=t, **k)


def attack_events(windup, active, recover, *more, cancel=.72):
    T = windup + active + recover
    return [ev('hit_start', windup / T), ev('hit_end', (windup + active) / T), ev('cancel_window', cancel, end=1.0), *more]


def clips():
    out = []

    def clip(name, sec, keys, **k):
        k.setdefault('base', STANCE)
        k.setdefault('springs', CLOTH)
        out.append(A.Clip(name, sec, keys, **k))

    # starving and restless: panting, then the head snaps round as if it had heard a bell
    clip('idle', 3.2, [
        (0, {}),
        (.16, dict(hips_pos=(.03, -.06, -.12), hips=(7, -4, 2), chest=(8, -8, 3), head=(-2, 10, 8), forearm_L=(44, 0, 0), fingers_L=(26, 0, 0))),
        (.255, dict(hips_pos=(.03, -.06, -.12), hips=(7, -4, 2), chest=(9, -9, 3), head=(2, 12, 10), fingers_L=(30, 0, 0)), 'hold'),
        (.285, dict(hips_pos=(.02, -.08, -.10), hips=(5, -2, 0), chest=(-2, 8, -5), head=(-14, -34, -20), upperarm_L=(22, 0, -12), fingers_L=(-14, 0, 0), forearm_R=(40, 0, 0)), 'snap'),
        (.36, dict(hips_pos=(.02, -.08, -.10), hips=(5, -2, 0), chest=(0, 8, -5), head=(-10, -28, -14), upperarm_L=(20, 0, -14), fingers_L=(-8, 0, 0), forearm_R=(38, 0, 0))),
        (.52, dict(hips_pos=(-.03, -.07, -.13), hips=(8, 5, -3), spine=(8, 0, -2), chest=(9, 2, -2), head=(4, -8, -4), forearm_R=(20, 0, 0), hand_R=(12, 0, 0))),
        (.66, dict(hips_pos=(-.03, -.07, -.13), hips=(8, 5, -3), spine=(9, 0, -2), chest=(11, 3, -2), head=(6, -6, -6), fingers_L=(20, 0, 0)), 'hold'),
        (.69, dict(hips_pos=(-.02, -.05, -.12), hips=(8, 2, -2), chest=(5, -10, 6), head=(-12, 26, 18), upperarm_R=(12, 0, -4), hand_R=(-24, 0, 0), fingers_L=(0, 0, 0)), 'snap'),
        (.73, dict(hips_pos=(-.02, -.05, -.12), hips=(8, 2, -2), chest=(7, -8, 4), head=(-4, 18, 24), upperarm_R=(9, 0, -8), hand_R=(-14, 0, 0)), 'snap'),
        (.86, dict(head=(-8, 10, 8)))],
        loop=True, overlap=.05, breathe=(2.6, 4), noise=.9, events=[ev('sfx_cue', .27, id='enemy.husk.voice', socket='Socket_Head')])

    # shamble: a heavy fall onto the left leg, the right one is dragged after
    feet0 = dict(foot_L=(.02, .02, 0, 0, 8), foot_R=(-.04, -.03, 0, 0, 22))
    W = {**STANCE, **feet0, 'hips_pos': (0, -.05, -.11), 'hips': (9, 0, 0), 'chest': (9, 0, 0), 'head': (-10, 4, 4)}
    clip('walk', .8, [
        (0, dict(hips_pos=(-.02, -.04, -.12), hips=(9, -11, -3), chest=(9, 10, 5), upperarm_L=(-6, 0, -26), upperarm_R=(26, 0, -16), forearm_R=(36, 0, 0), head=(-10, 0, -4))),
        (.18, dict(hips_pos=(.045, -.04, -.16), hips=(13, -4, 6), spine=(8, 0, -4), chest=(13, 4, -7), head=(-6, 2, 10))),
        (.34, dict(hips_pos=(.04, -.05, -.10), hips=(8, 3, 4), chest=(8, -4, -5))),
        (.5, dict(hips_pos=(.0, -.05, -.11), hips=(8, 10, 1), chest=(7, -12, -4), upperarm_L=(36, 0, -20), forearm_L=(42, 0, 0), upperarm_R=(-12, 0, -20), forearm_R=(18, 0, 0), head=(-12, 8, 4))),
        (.68, dict(hips_pos=(-.035, -.05, -.125), hips=(9, 3, -5), chest=(9, -4, 6), head=(-9, 4, 0))),
        (.84, dict(hips_pos=(-.03, -.05, -.085), hips=(8, -5, -4), chest=(8, 5, 6)))],
        loop=True, base=W, gait=dict(stride=1.1, lift=.075, duty=.64, width=1.25, heel=30, toe=10), overlap=.06, noise=.5)

    # run: thrown forward, both arms trail like broken wings, head up and hunting
    Q = {**STANCE, 'foot_L': (0, .03, 0, 0, 4), 'foot_R': (0, .03, 0, 0, 6), 'hips': (24, 0, 0), 'spine': (4, 0, 0), 'chest': (6, 0, 0), 'neck': (4, 0, 0), 'head': (-30, 0, 0),
         'upperarm_L': (-62, 0, -6), 'forearm_L': (16, 0, 0), 'hand_L': (-22, 0, 0), 'fingers_L': (-6, 0, 0), 'upperarm_R': (-54, 0, 2), 'forearm_R': (20, 0, 0), 'hand_R': (-10, 0, 0)}
    clip('run', .467, [
        (0, dict(hips_pos=(-.01, -.10, -.13), hips=(24, -14, -3), chest=(6, 15, 4), upperarm_L=(-74, 0, -8), upperarm_R=(-38, 0, 4), head=(-30, -4, -3))),
        (.17, dict(hips_pos=(.02, -.10, -.20), hips=(30, -5, 4), spine=(8, 0, 0), chest=(10, 6, -4), head=(-38, -2, 4))),
        (.41, dict(hips_pos=(.01, -.08, -.05), hips=(20, 9, 3), chest=(2, -8, -3), head=(-26, 3, 2))),
        (.5, dict(hips_pos=(.01, -.10, -.12), hips=(24, 14, 3), chest=(6, -15, -4), upperarm_L=(-44, 0, 0), upperarm_R=(-72, 0, -4), head=(-30, 4, 3))),
        (.67, dict(hips_pos=(-.02, -.10, -.21), hips=(31, 5, -4), spine=(8, 0, 0), chest=(10, -6, 4), head=(-39, 2, -4))),
        (.91, dict(hips_pos=(-.01, -.08, -.05), hips=(20, -9, -3), chest=(2, 8, 3), head=(-26, -3, -2)))],
        loop=True, base=Q, gait=dict(stride=2.15, lift=.24, duty=.36, width=.8, heel=62, toe=10), overlap=.045)

    # claw: coil over the back foot, sickle behind the skull; then the whole body is thrown after the blade
    wind = dict(hips_pos=(-.05, -.20, -.18), hips=(0, -24, 0), spine=(-8, -14, -4), chest=(-12, -28, -10), neck=(0, 12, 0), head=(6, 36, 10),
                upperarm_R=(128, 0, 0, -52), forearm_R=(82, 0, 0), hand_R=(-30, 0, 0), upperarm_L=(58, 0, 0, 6), forearm_L=(24, 0, 0), hand_L=(-30, 0, 0), fingers_L=(-22, 0, 0),
                foot_L=(.04, .20, 0, 0, 0), foot_R=(-.09, -.26, 0, 0, 34))
    coil = {**wind, 'hips_pos': (-.06, -.24, -.21), 'chest': (-16, -34, -12), 'upperarm_R': (136, 0, 0, -60), 'forearm_R': (92, 0, 0)}
    hitp = dict(hips_pos=(.03, .24, -.24), hips=(22, 20, 2), spine=(12, 10, 4), chest=(14, 26, 8), neck=(4, -8, 0), head=(-34, -26, -4),
                upperarm_R=(84, 0, 0, 24), forearm_R=(10, 0, 0), hand_R=(14, 0, 0), upperarm_L=(-46, 0, -4), forearm_L=(40, 0, 0), hand_L=(-10, 0, 0),
                foot_L=(.05, .46, 0, 0, 4), foot_R=(-.08, -.26, 0, -34, 26))
    over = {**hitp, 'hips_pos': (.05, .30, -.31), 'hips': (28, 28, 4), 'chest': (22, 36, 12), 'upperarm_R': (44, 0, -14, 56), 'forearm_R': (24, 0, 0), 'hand_R': (26, 0, 0), 'upperarm_L': (-62, 0, 4)}
    clip('attack1', .9, [(0, {}), (.19, wind, 'out'), (.30, coil), (.345, {**mix(coil, hitp, .4), 'foot_L': (.045, .34, .10, 12, 2)}, 'in'), (.389, hitp, 'linear'), (.46, over, 'out'),
                         (.60, {**over, 'hips_pos': (.05, .28, -.28), 'chest': (20, 33, 10)}), (.78, {**mix(over, STANCE, .55), 'foot_L': (.055, .30, .06, 4, 6)}, 'inout'), (1, {}, 'inout')],
         overlap=.018, events=attack_events(.35, .10, .45, ev('sfx_cue', .02, id='enemy.husk.windup', socket='Socket_Head'), ev('vfx_spawn', .35 / .9, id='hitspark', socket='Socket_RightHand'),
                                            ev('sfx_cue', .345, id='enemy.husk.attack', socket='Socket_RightHand'), ev('footstep', .40, socket='Socket_Ground'), ev('footstep', .92, socket='Socket_Ground')))

    # leap: sinks to all fours, springs with both arms over the head, lands on them. The sim lifts the body, so the clip hardly does.
    low = dict(hips_pos=(0, -.20, -.40), hips=(36, 0, 0), spine=(6, 0, 0), chest=(8, 0, 0), neck=(0, 0, 0), head=(-52, 0, 0), upperarm_L=(-64, 0, 6), forearm_L=(18, 0, 0), hand_L=(-26, 0, 0),
               upperarm_R=(-58, 0, 10), forearm_R=(16, 0, 0), hand_R=(-20, 0, 0), foot_L=(.09, .10, 0, 0, 18), foot_R=(-.09, -.12, 0, -14, 22), leg_ik=1)
    low2 = {**low, 'hips_pos': (0, -.24, -.46), 'hips': (42, 0, 0), 'upperarm_L': (-78, 0, 10), 'upperarm_R': (-72, 0, 14), 'foot_R': (-.09, -.12, 0, -26, 22)}
    off = dict(hips_pos=(0, .20, .02), hips=(38, 0, 0), spine=(-12, 0, 0), chest=(-16, 0, 0), neck=(0, 0, 0), head=(-24, 0, 0), upperarm_L=(104, 0, 0, 0), forearm_L=(26, 0, 0), hand_L=(-20, 0, 0), fingers_L=(-24, 0, 0),
               upperarm_R=(96, 0, 0, -8), forearm_R=(30, 0, 0), hand_R=(-20, 0, 0), leg_ik=0, thigh_L=(-34, 0, 4), shin_L=(24, 0, 0), thigh_R=(-46, 0, 4), shin_R=(18, 0, 0))
    apex = {**off, 'hips_pos': (0, .12, .04), 'hips': (16, 0, 0), 'spine': (-14, 0, 0), 'chest': (-20, 0, 0), 'head': (-6, 0, 0), 'upperarm_L': (158, 0, 0, -4), 'upperarm_R': (156, 0, 0, -10), 'forearm_L': (48, 0, 0), 'forearm_R': (62, 0, 0),
            'thigh_L': (62, 0, 8), 'shin_L': (92, 0, 0), 'thigh_R': (26, 0, 10), 'shin_R': (100, 0, 0)}
    land = dict(hips_pos=(0, .06, -.40), hips=(44, 0, 0), spine=(12, 0, 0), chest=(14, 0, 0), neck=(0, 0, 0), head=(-48, 0, 0), upperarm_L=(62, 0, 0, 6), forearm_L=(12, 0, 0), hand_L=(-18, 0, 0), fingers_L=(-16, 0, 0),
                upperarm_R=(60, 0, 0, 2), forearm_R=(12, 0, 0), hand_R=(10, 0, 0), foot_L=(.10, .20, 0, 0, 16), foot_R=(-.10, -.08, 0, -18, 24), leg_ik=1)
    land2 = {**land, 'hips_pos': (0, .04, -.48), 'hips': (52, 0, 0), 'chest': (18, 0, 0), 'head': (-40, 0, 0), 'upperarm_L': (50, 0, 0, 10), 'upperarm_R': (48, 0, 0, 8)}
    clip('special1', 1.44, [(0, {}), (.15, low, 'out'), (.30, low2), (.347, off, 'in'), (.46, apex, 'out'), (.53, {**mix(apex, land, .35), 'leg_ik': .5}, 'in'), (.583, land, 'linear'), (.64, land2, 'out'),
                            (.76, {**land, 'chest': (10, 6, 0), 'head': (-40, -8, 6)}, 'inout'), (1, {}, 'inout')],
         overlap=.02, noise=.6, events=attack_events(.5, .34, .6, ev('sfx_cue', .02, id='enemy.husk.windup', socket='Socket_Head'), ev('sfx_cue', .33, id='enemy.husk.attack', socket='Socket_Head'), ev('vfx_spawn', .583, id='impactring', socket='Socket_Ground'),
                                                     ev('footstep', .583, socket='Socket_Ground'), ev('footstep', .60, socket='Socket_Ground'), cancel=.78))

    rec = dict(hips_pos=(-.03, -.20, -.10), hips=(-10, -10, 4), spine=(-14, -8, 4), chest=(-24, -20, 10), neck=(-10, 0, 0), head=(26, -18, -16), upperarm_L=(56, 0, 14), forearm_L=(52, 0, 0), hand_L=(-30, 0, 0),
               upperarm_R=(34, 0, 22), forearm_R=(48, 0, 0), foot_R=(-.08, -.24, 0, 0, 20), foot_L=(.06, .10, .02, 14, 8))
    clip('hit', .3, [(0, mix(STANCE, rec, .35)), (.24, rec, 'out3'), (.5, {**mix(rec, STANCE, .25), 'chest': (-10, -16, 6)}), (1, {}, 'inout')], overlap=.015, springs={**CLOTH, '*': {**CLOTH['*'], 'inertia': .9}})

    # stunned: knees give, the head rolls on the rope
    Z = {**STANCE, 'hips_pos': (0, -.06, -.17), 'hips': (10, 0, 0), 'spine': (10, 0, 0), 'chest': (12, 0, 0), 'neck': (20, 0, 0), 'head': (16, 0, 0), 'upperarm_L': (30, 0, -34), 'forearm_L': (8, 0, 0), 'hand_L': (14, 0, 0), 'upperarm_R': (28, 0, -32),
         'forearm_R': (8, 0, 0), 'hand_R': (10, 0, 0), 'foot_L': (.09, .10, 0, 0, 2), 'foot_R': (-.08, -.12, 0, 0, 10)}
    clip('stun', 1.4, [(0, dict(hips_pos=(.07, -.04, -.17), hips=(8, 6, 7), chest=(8, 8, 8), head=(10, 14, 24))), (.25, dict(hips_pos=(.0, .03, -.21), hips=(18, 0, 0), chest=(20, 0, 0), head=(28, 0, 4))),
                       (.5, dict(hips_pos=(-.07, -.05, -.16), hips=(8, -6, -7), chest=(8, -8, -8), head=(8, -14, -26))), (.75, dict(hips_pos=(0, -.13, -.14), hips=(2, 0, 0), chest=(0, 0, 0), head=(-10, 0, -6)))],
         loop=True, base=Z, overlap=.13, noise=.6)

    # death: struck off its feet and thrown on its back
    fly = dict(hips_pos=(-.03, -.34, -.18), hips=(-46, -14, 6), spine=(-10, 0, 0), chest=(-16, -10, 0), neck=(6, 0, 0), head=(34, 0, 0), upperarm_L=(78, 0, 6), forearm_L=(28, 0, 0), upperarm_R=(66, 0, 26), forearm_R=(40, 0, 0),
               leg_ik=0, thigh_L=(34, 0, 6), shin_L=(38, 0, 0), thigh_R=(12, 0, 14), shin_R=(66, 0, 0))
    down = dict(hips_pos=(-.05, -.42, -.77), hips=(-84, -22, 8), spine=(-22, 0, 4), chest=(-34, 0, 6), neck=(-14, 0, 0), head=(-10, -26, 18), upperarm_L=(30, 0, 46), forearm_L=(28, 0, 0), hand_L=(10, 0, 0), fingers_L=(30, 0, 0),
                upperarm_R=(16, 0, 34), forearm_R=(58, 0, 0), hand_R=(10, 0, 0), leg_ik=0, thigh_L=(20, 14, 12), shin_L=(46, 0, 0), thigh_R=(-6, 20, 26), shin_R=(34, 0, 0))
    clip('death', .75, [(0, mix(STANCE, rec, .5)), (.12, {**rec, 'hips_pos': (0, -.22, -.04), 'leg_ik': 1}, 'out'), (.32, fly, 'linear'), (.55, down, 'in'),
                        (.68, {**down, 'hips': (-80, -22, 8), 'thigh_L': (44, 14, 12), 'shin_L': (60, 0, 0), 'thigh_R': (14, 20, 24), 'upperarm_L': (44, 0, 40), 'forearm_L': (40, 0, 0), 'head': (8, -20, 14)}, 'out'), (.88, down, 'in'), (1, down)],
         overlap=.02, events=[ev('sfx_cue', 0.02, id='enemy.husk.death', socket='Socket_Head'), ev('footstep', .55, socket='Socket_Ground')])

    # second death: the knees go, it folds over them and lies on its face
    knee = dict(hips_pos=(.03, .02, -.44), hips=(14, 6, 6), spine=(16, 0, 4), chest=(16, 8, 6), neck=(16, 0, 0), head=(20, 10, 14), upperarm_L=(20, 0, -20), upperarm_R=(-10, 0, -10), forearm_L=(40, 0, 0), forearm_R=(20, 0, 0),
                leg_ik=0, thigh_L=(28, 0, 8), shin_L=(112, 0, 0), thigh_R=(6, 0, 10), shin_R=(98, 0, 0), foot_L=(0, 0, 0), foot_R=(0, 0, 0))
    face = dict(hips_pos=(.05, .02, -.78), hips=(76, 16, 14), spine=(-6, 0, 6), chest=(-14, 6, 8), neck=(-24, 0, 0), head=(-8, 44, 20), upperarm_L=(96, 0, 30), forearm_L=(46, 0, 0), hand_L=(-10, 0, 0), fingers_L=(24, 0, 0),
                upperarm_R=(-6, 0, 10), forearm_R=(26, 0, 0), hand_R=(0, 0, 0), leg_ik=0, thigh_L=(38, 0, 22), shin_L=(72, 0, 0), thigh_R=(-4, 0, 14), shin_R=(22, 0, 0), foot_L=(0, 0, 0), foot_R=(0, 0, 0))
    clip('death2', .75, [(0, mix(STANCE, rec, .4)), (.10, {**mix(STANCE, rec, .6), 'leg_ik': 1}, 'out'), (.36, knee, 'in'), (.46, {**knee, 'hips_pos': (.03, .03, -.46), 'hips': (24, 8, 8), 'chest': (24, 8, 6)}, 'out'), (.70, face, 'in'),
                         (.80, {**face, 'hips': (73, 16, 12), 'chest': (-18, 6, 8), 'head': (-16, 40, 18)}, 'out'), (.92, face, 'in'), (1, face)],
         overlap=.03, events=[ev('sfx_cue', 0.02, id='enemy.husk.death', socket='Socket_Head'), ev('footstep', .36, socket='Socket_Ground'), ev('footstep', .70, socket='Socket_Ground')])

    # out of the grave: one claw, the sickle hooks the edge, then it drags the rest after itself
    under = dict(hips_pos=(0, -.05, -2.05), hips=(-4, 0, 0), spine=(-14, 0, 0), chest=(-24, 0, 0), neck=(-10, 0, 0), head=(-20, 0, 0), upperarm_L=(172, 0, 0, 0), forearm_L=(8, 0, 0), hand_L=(-20, 0, 0), fingers_L=(-20, 0, 0),
                 upperarm_R=(120, 0, 0, 0), forearm_R=(80, 0, 0), hand_R=(-20, 0, 0), leg_ik=0, thigh_L=(4, 0, 0), shin_L=(10, 0, 0), thigh_R=(-4, 0, 0), shin_R=(14, 0, 0), foot_L=(0, 0, 0), foot_R=(0, 0, 0))
    grab = {**under, 'hips_pos': (0, -.10, -1.12), 'chest': (-14, 14, 0), 'head': (-34, 0, 0), 'upperarm_L': (118, 0, 0, 0), 'forearm_L': (56, 0, 0), 'hand_L': (24, 0, 0), 'upperarm_R': (150, 0, 0, -12), 'forearm_R': (40, 0, 0)}
    pull = {**under, 'hips_pos': (0, -.08, -.72), 'hips': (22, 0, 0), 'spine': (4, 0, 0), 'chest': (4, -14, 0), 'head': (-46, 0, 0), 'upperarm_L': (72, 0, 6, 0), 'forearm_L': (36, 0, 0), 'hand_L': (-34, 0, 0), 'upperarm_R': (92, 0, 0, 0), 'forearm_R': (30, 0, 0), 'hand_R': (30, 0, 0),
            'thigh_L': (74, 0, 10), 'shin_L': (90, 0, 0), 'thigh_R': (20, 0, 8), 'shin_R': (60, 0, 0)}
    rise = {**STANCE, 'hips_pos': (0, .02, -.40), 'hips': (38, 0, 0), 'chest': (12, 0, 0), 'head': (-46, 0, 0), 'upperarm_L': (52, 0, 0, 4), 'forearm_L': (18, 0, 0), 'upperarm_R': (46, 0, 4, 0), 'forearm_R': (24, 0, 0), 'leg_ik': 1, 'foot_L': (.08, .16, 0, 0, 14), 'foot_R': (-.08, -.16, 0, -10, 20)}
    clip('spawn', .9, [(0, under), (.20, {**under, 'hips_pos': (0, -.06, -1.50)}, 'out'), (.36, grab, 'inout'), (.56, pull, 'inout'), (.76, rise, 'inout'), (.86, {**rise, 'hips_pos': (0, -.04, -.26), 'chest': (-6, 10, 6), 'head': (-30, -20, -10)}, 'out'), (1, {}, 'inout')],
         overlap=.02, events=[ev('sfx_cue', .02, id='enemy.emerge', socket='Socket_Ground'), ev('vfx_spawn', .08, id='gravespawn', socket='Socket_Ground'), ev('sfx_cue', .62, id='enemy.husk.voice', socket='Socket_Head')])
    return out


class Skin:
    """The bound mesh in numpy: lowest point per frame without a depsgraph."""

    def __init__(self, arm, lo, skip=('rag', 'cord', 'fray', 'shroud')):
        import json
        self.p = np.column_stack([co(lo), np.ones(len(lo.data.vertices))])
        part = get_attr(lo, 'mg_part')
        names = [m['name'] for m in json.loads(lo['mg_parts'])]
        self.body = ~np.isin(part, [i for i, n in enumerate(names) if n.startswith(tuple(skip))])
        g = [v.name for v in lo.vertex_groups]
        self.w = {n: np.zeros(len(self.p)) for n in g}
        for v in lo.data.vertices:
            for e in v.groups:
                self.w[g[e.group]][v.index] = e.weight
        self.rest = {b.name: np.linalg.inv(np.array(b.matrix_local)) for b in arm.data.bones}

    def verts(self, P):
        out = np.zeros((len(self.p), 3))
        for n, w in self.w.items():
            i = np.nonzero(w)[0]
            if len(i):
                M = np.array(P[n]) @ self.rest[n]
                out[i] += (self.p[i] @ M[:3].T) * w[i, None]
        return out


def write_grounded(arm, lo, cl):
    """Deaths rest exactly on the floor: the whole body moves up or down by its lowest point once it has fallen."""
    sk = Skin(arm, lo)
    Rg = A.Rig(arm)
    for c in cl:
        fr = A.solve(Rg, c)
        z = np.array([sk.verts(P)[sk.body, 2].min() for P in fr])
        if c.name in ('death', 'death2'):
            t = np.linspace(0, 1, len(fr))
            free = sm(.25, .5, t)                                      # airborne first, on the floor from half-way
            dz = np.where(z < -.012, -.012 - z, (-.012 - z) * free)
            for P, d in zip(fr, dz):
                for b in P:
                    P[b].translation.z += d
            v = sk.verts(fr[-1])
            mg.log(c.name, 'rests: top', round(float(v[:, 2].max()), 2), 'reach', round(float(np.linalg.norm(v[:, :2], axis=1).max()), 2), 'lifted', np.round(dz[-1], 3))
        elif c.name != 'spawn':
            mg.log(f'{c.name}: lowest point {z.min():.3f} .. {z.max():.3f}')
        A.write(arm, c, fr)
    A.rest(arm)
    return cl


def follow(arm, lo, parts, src):
    """Give things that lie on the body (ropes, nails) the weights of the skin under them, so that they never sink in."""
    import json
    names = [m['name'] for m in json.loads(lo['mg_parts'])]
    part = get_attr(lo, 'mg_part')
    p = co(lo)
    base = np.nonzero(np.isin(part, [names.index(n) for n in src]))[0]
    kd = KDTree(len(base))
    for i in base:
        kd.insert(p[i], int(i))
    kd.balance()
    vs = lo.data.vertices
    for i in np.nonzero(np.isin(part, [names.index(n) for n in parts]))[0]:
        acc = {}
        for _, j, d in kd.find_n(p[i], 4):
            for e in vs[j].groups:
                acc[e.group] = acc.get(e.group, 0) + e.weight / (d + .004)
        best = sorted(acc.items(), key=lambda x: -x[1])[:4]
        s = sum(w for _, w in best)
        for g in lo.vertex_groups:
            g.remove([int(i)])
        for g, w in best:
            lo.vertex_groups[g].add([int(i)], w / s, 'REPLACE')


def rig():
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    R.bind(lo, arm)
    follow(arm, lo, ['ropeA', 'ropeB', 'nails', 'knot'], ['trunk'])
    t = R.table(arm)
    g, x, z = grip_frame(t)
    d = unit(R.J(t, 'hand_L', 1) - R.J(t, 'hand_L'))
    R.sockets(arm, right=dict(loc=g, along=z, edge=x), left=dict(loc=R.J(t, 'hand_L', .75) + np.array([-.707, 0, -.707]) * .03, along=(0, -1, 0), edge=d))
    cl = write_grounded(arm, lo, clips())
    OUT.mkdir(parents=True, exist_ok=True)
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=1.55, max_tris=6000, events_path=OUT / 'anim-events.json')


def preview():
    V.sheet(OUT / f'{ID}.glb', WORK / 'sheet.png', clips=['idle'])


def poses():
    """Strips with the phases that matter; `-- poses attack1 run` renders only these."""
    ph = dict(attack1=[0, .19, .33, .389, .46, .62, .8, 1], special1=[0, .15, .30, .347, .46, .583, .64, .8], hit=[0, .24, .5, .8], death=[0, .12, .32, .45, .55, .68, .85, 1], death2=[0, .1, .25, .36, .5, .6, .72, 1],
              spawn=[0, .2, .36, .46, .56, .66, .76, .88], run=[i / 8 for i in range(8)], walk=[i / 8 for i in range(8)], stun=[i / 6 for i in range(6)], idle=[0, .16, .285, .36, .52, .69, .73, .86])
    want = [a for a in mg.util.args() if a in ph] or list(ph)
    for c in want:
        V.sheet(OUT / f'{ID}.glb', WORK / f'pose_{c}.png', clips=[c], phases=ph[c], with_turn=False, with_game=False)


if __name__ == '__main__':
    mg.run(dict(high=high, bake=bake, rig=rig, preview=preview, poses=poses), WORK)
