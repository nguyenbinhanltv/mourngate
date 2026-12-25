"""Starved Husk: hunched grave-corpse, overlong arms, bell-rope bindings, a rusty sickle grown into the right hand, embers behind the ribs.

node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/husk.py -- high bake rig
That rebuilds the asset; without stage names the previews are rendered too (on the CPU, about two minutes). `-- poses attack1 run` writes strips of these clips only.
"""
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smoothstep as sm, unit  # noqa: E402

ID = 'husk'
WORK = mg.ROOT / 'artifacts/art/husk'
OUT = mg.ROOT / 'public/assets/characters/husk'
EMBER = 0.22                       # resting glow, hidden under the hunch; the game multiplies it by up to five while the husk winds up
PALE, STEEL = '#94876d', '#bdb7a8'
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
    R.add_chain(t, 'ragF', 'hips', [(0, -.115, .93), (0, -.155, .66), (0, -.17, .34)])
    R.add_chain(t, 'ragB', 'hips', [(0, .125, .95), (.01, .175, .60), (.03, .20, .20)])
    R.add_chain(t, 'ragL', 'hips', [(.135, .02, .93), (.175, .02, .64)])
    R.add_chain(t, 'tail', 'hips', [(-.10, .14, .94), (-.135, .225, .62), (-.165, .29, .33), (-.18, .36, .07)])
    R.add_chain(t, 'shroud', 'chest', [(.13, -.04, 1.36), (.14, .08, 1.16), (.14, .16, .95), (.14, .19, .72)])
    R.add_bone(t, 'flap', 'chest', (.15, -.235, 1.43), (.13, -.355, 1.09))    # front of the shroud: hangs by itself, see drape()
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
    """On top of any smart material, by point attributes 0..1: hk_pale bare bone, hk_void burnt hollows, hk_glow embers in them."""
    g = MT.G(m.node_tree)
    b = B._principled(m)
    a = g.attr('hk_glow')
    P = g.attr('mg_pos', 1)
    n = g.noise(P, 26, 4, .65)
    h = g.sat(g.mul(a, g.step(n, .3, .66, .3, 1.2)))
    old = b.inputs['Base Color'].links[0].from_socket
    soot = g.mul(g.attr('hk_soot'), g.step(g.noise(P, 13, 4, .65), .28, .6, .55, 1.0))
    c = g.mix(g.mul(soot, .85), old, g.mix(g.step(n, .4, .7), '#1d1512', '#2e2019'))
    pale = g.mul(g.attr('hk_pale'), g.step(g.noise(P, 17, 4, .6), .26, .52, .45, 1.0))
    c = g.mix(pale, c, g.mix(.5, g.mix(1.0, c, (2.7, 2.6, 2.4), 'MULTIPLY'), PALE))
    void = g.sat(g.mul(g.attr('hk_void'), g.step(n, .25, .55, .6, 1.3)))
    g.put(b.inputs['Base Color'], g.mix(g.step(g.math('MAXIMUM', h, void), .04, .4), c, '#070505'))
    c = g.mix(g.step(h, .5, .9), g.mix(g.step(h, .08, .6), '#000000', '#b8370f'), '#ff9040')
    g.put(b.inputs['Emission Color'], c)
    b.inputs['Emission Strength'].default_value = EMBER
    return m


def with_steel(m):
    """A whetted band along the cutting edge (hk_steel 0..1). Hardly metallic: the game mirrors no surroundings, so bare metal turns black."""
    g = MT.G(m.node_tree)
    b = B._principled(m)
    k = g.mul(g.attr('hk_steel'), g.step(g.noise(g.attr('mg_pos', 1), 42, 4, .6), .27, .40, .25, 1.0))
    for name, v in (('Base Color', STEEL), ('Roughness', .42), ('Metallic', .2)):
        s = b.inputs[name]
        old = s.links[0].from_socket if s.links else s.default_value
        g.put(s, g.mix(k, old, v) if name == 'Base Color' else g.lerp(k, old, v))
    return m


def mats():
    # In the crypt light only the lightest tenth of a husk is as bright as the floor: skull, ropes, shroud and the cutting edge carry the read,
    # legs and rags sink away below them.
    skin = dict(base='#4e473d', dark='#2f2723', light='#655b4e', tint='#3f2a21', tint_amount=.45, edge='#968a70', edge_amount=.65, dirt='#17100e', pattern_dark=.22, macro=6, grime='#231a15', grime_amount=.7, grime_z=(.05, .85))
    return dict(
        skin=with_embers(MT.dead_skin('skin', **skin)),
        face=with_embers(MT.dead_skin('face', **{**skin, 'base': '#85795f', 'light': '#aa9c7d', 'dark': '#443830', 'edge': '#c4b592', 'grime_amount': 0})),
        rope=MT.linen('rope', base='#927b52', dark='#54412b', light='#b39c6c', edge='#c6b07f', tint='#573b26', tint_amount=.5, dirt='#1f160f', grime_amount=.25, detail=2),
        haft=MT.wood('haft', base='#33271f', dark='#1c1512', light='#4d3b2e', edge='#6d5a47', grime_amount=0, detail=2),
        rag=MT.linen('rag', base='#382e27', dark='#1f1915', light='#4d4035', edge='#5e5044', tint='#3f1f1a', tint_amount=.5, grime='#1c1511', dirt='#120d0a'),
        shroud=MT.linen('shroud', base='#5a5243', dark='#342e27', light='#776c58', edge='#8b806a', tint='#4a2b22', tint_amount=.5, dirt='#1d1610', grime_amount=.6, grime='#2a1f18', grime_z=(.7, 1.15)),
        iron=with_steel(MT.rusted_iron('iron', detail=2.5, grime_amount=0, edge='#9b8e7c', edge_amount=.45, base='#54402f', light='#74533c', dark='#33302d', tint='#6b4a36', patina='#664632')),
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
    reg = sm(.43, .47, ue) * (1 - sm(.86, .90, ue)) * sm(14, 26, deg) * (1 - sm(150, 170, deg))
    cc, _, b = tr.at(uu)
    rx, ry = tr.radii(uu)
    rel = p - cc
    out = np.sqrt((rel[:, 0] / rx) ** 2 + (np.einsum('ij,ij->i', rel, b) / ry) ** 2)
    reg *= 1 - sm(1.12, 1.24, out)
    patch = sm(-.34, -.02, noise.fbm(p, 9, 3, 5) + .08 * np.sign(-s)) * sm(-.46, -.22, noise.fbm(p, 34, 2, 8))
    gap = sm(.016, .027, d)
    void = gap * reg * patch
    set_co(o, p - normals(o) * (gap * reg * .006 + void * .017)[:, None])
    set_attr(o, 'hk_void', np.clip(K.smooth_field(o, void, 1, .5), 0, 1))
    glow = void * sm(76, 106, deg)                                     # embers on the breast and belly only: seen when it rears up, black while it stoops
    halo = K.smooth_field(o, glow, 14, .8)                             # light bleeds into the skin round every gap
    set_attr(o, 'hk_glow', np.clip(np.maximum(K.smooth_field(o, glow, 1, .5), halo * .5), 0, 1))
    blade = sm(1.13, 1.26, out) * (1 - sm(72, 92, deg)) * sm(.60, .70, uu)
    ridge = sm(1.16, 1.34, out) * (1 - sm(15, 26, deg)) * sm(.12, .3, uu)
    set_attr(o, 'hk_pale', np.clip(np.maximum(.85 * K.smooth_field(o, blade, 14, .6), K.smooth_field(o, ridge, 3, .5)), 0, 1))
    mg.set_mat(o, skin)
    keep = lambda P, N: 1 - .8 * np.clip(get_attr(o, 'hk_void') * 1.5, 0, 1)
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
    set_attr(o, 'hk_soot', .8 * sm(1.0, 1.45, s))                        # only the fingers are burnt: bare forearms are half of the silhouette
    set_attr(o, 'hk_pale', sm(-.32, .08, s) * (1 - .75 * sm(.98, 1.3, s)))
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
    if m > 0:
        ob = [S.tube('fem', [hp + (0, 0, -.01), hp * .5 + kn * .5 + F * .012, kn + (0, 0, .06), kn], [.066, .05, .038, .042], seg=16, sub=20),
              S.tube('ham', [hp + (.01 * m, .03, -.05), hp * .5 + kn * .5 - F * .03, kn - F * .026], [.034, .03, .016], seg=10, sub=12)]
    else:                                                             # rotted to the bone where the rags are gone: shaft, flared knee, one string of flesh
        ob = [S.tube('fem', [hp + (0, 0, -.01), hp * .82 + kn * .18, hp * .66 + kn * .34 + F * .010, hp * .4 + kn * .6 + F * .012, kn + (0, 0, .055), kn + (0, 0, .01)], [.066, .046, .029, .026, .035, .045], seg=16, sub=26),
              S.tube('ham', [hp + (.02 * m, .035, -.05), hp * .55 + kn * .45 - F * .040, kn - F * .028], [.030, .012, .014], seg=10, sub=12)]
    ob += [S.ball('kneecap', kn + F * .026, (.034, .028, .04)), S.ball('knee', kn, (.045, .045, .046)),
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
    if m < 0:
        s = ((co(o) - hp) @ (kn - hp)) / ((kn - hp) @ (kn - hp))
        set_attr(o, 'hk_pale', sm(.13, .27, s) * (1 - sm(1.02, 1.16, s)))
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
    w = np.interp(np.linspace(0, 1, 40), [0, .12, .35, .6, .85, 1], [.018, .034, .062, .066, .038, .002])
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
    p = co(blade)
    i = np.array([kd.find((x, 0, z))[1] for x, _, z in p])
    inner = np.einsum('ij,ij->i', p[:, [0, 2]] - path[i], N[i]) + w[i]     # metres from the cutting edge
    set_attr(blade, 'hk_steel', 1 - sm(.019, .029, inner + .004 * noise.fbm(p, 24, 2, 6)))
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
    # the fire in the chest shows in the throat and, barely, at the bottom of the eye sockets
    p = co(o) - c
    glow = np.zeros(len(p))
    for q, r0, k in (((.034, -.078, -.014), .021, .62), ((-.034, -.078, -.014), .021, .62), ((0, -.052, -.104), .036, .95)):
        glow = np.maximum(glow, k * (1 - sm(r0 * .55, r0, np.linalg.norm(p - q, axis=1))))
    set_attr(o, 'hk_glow', K.smooth_field(o, glow, 2, .5))
    set_attr(o, 'hk_pale', .85 * sm(-.012, .036, p[:, 2] + .25 * p[:, 1]) * (1 - .55 * sm(.02, .22, noise.fbm(p, 24, 3, 12))))  # the bald crown is what the camera sees first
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
        P.add('arm' + sfx, limb_arm(t, sfx, m, M['skin'], M['rope']), 800 if m > 0 else 560, voxel=.0062)
        P.add('leg' + sfx, limb_leg(t, sfx, m, M['skin']), 330, texel=.85)
    P.add('sickle', sickle(t, M['iron'], M['haft']), 430, bone='hand_R', texel=1.25)
    head, hc = head_mesh(t, M['face'])
    P.add('head', head, 590, bone=['head', 'neck'], power=6, texel=1.35)
    HB = bvh(head)

    # bell rope: across the ribs, round the waist, under the jaw and over the skull, round the throat
    a = np.arange(0, 360, 20.0)
    on = lambda u, deg, off: np.array([cast(TB, tr.at(x)[0], tr.pt(x, y) - tr.at(x)[0], off) for x, y in zip(u, deg)])
    loops = [('ropeA', on(.70 + .16 * np.sin(np.radians(a + 20)), a, .010), .0185, 14),
             ('ropeB', on(.60 + .13 * np.cos(np.radians(a + 60)), a, .010), .0175, 14)]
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
    knot = K.fuse([S.tube('k', [k0 + np.array(q) * .001 for q in path], [.017, .02, .019, .013], seg=8, sub=18) for path in
                   ([(-46, 8, 20), (-10, 24, 26), (28, 26, -6), (40, 2, -34)], [(44, 4, 24), (12, 32, 10), (-24, 28, -12), (-34, 6, -40)], [(-8, 4, 40), (-14, 34, 6), (4, 34, -22), (22, 10, -46)])], .006, 'knot', mat=M['rope'])
    K.displace(knot, .004, 40, 2, 3, 'ridged')
    cord = [k0, J('cord_2') + (.012, 0, 0), J('cord_3') + (-.012, 0, 0), J('cord_3', 1)]
    hi, lo = loop_rope('cord', cord, .018, 9, M['rope'], seg=4, closed=False)
    end = J('cord_3', 1)
    fr = K.fuse([S.tube('f', [end + (0, 0, .04), end + (*r.normal(0, .018, 2), -.03), end + (*r.normal(0, .035, 2), -.10)], [.013, .011, .004], seg=6, sub=8) for _ in range(5)], .006, 'fray', mat=M['rope'])
    P.add('cord', hi, 0, low=lo, bone=['spine', 'cord'], power=5)
    P.add('knot', knot, 60, bone=['spine', 'chest'])
    P.add('fray', fr, 44, bone='cord_3')

    # grave rags knotted at the hips
    def panel(name, mid, half, rows, tris, bones, seed, folds, torn=.3, rips=3, cut=(1, 1)):
        """Hanging rag: rows of (z, radius x, radius y, share of the width, shift), `mid` / `half` angles from the spine; `cut`: length at its right and left end."""
        curves = []
        for z, rx, ry, w, dx in rows:
            q = np.radians(np.linspace(mid - half * w, mid + half * w, 13))
            z = rows[0][0] + (z - rows[0][0]) * np.interp(q, (q[0], q[-1]), cut)
            curves.append(np.stack([np.sin(q) * rx + dx, .015 + np.cos(q) * ry, z + .012 * np.sin(q * 3 + seed)], 1))
        c = S.cloth(name, curves, res=(int(half * 1.3) + 20, 70), folds=folds, fold_amp=.026, fold_top=.3, torn=torn, rips=rips, holes=3, thick=.017, seed=seed, mat=M['rag'])
        K.remesh(c, .0092)
        K.displace(c, .005, 10, 4, seed, 'ridged')
        K.displace(c, .013, 4, 3, seed + 1, vector=True)
        push_out(c, TB, .006, .06)
        P.add(name, c, tris, bone=['hips'] + bones, power=3, smooth=3, texel=.9)
    # the right hip is bare: short rags beside it, a long torn strip that trails behind, the longest hem on the other side
    panel('ragBack', 20, 66, [(1.0, .112, .115, 1, 0), (.90, .165, .165, 1, 0), (.68, .19, .20, .92, .01), (.44, .20, .235, .8, .02), (.24, .20, .25, .62, .03)], 330, ['ragB', 'ragL'], 22, 4, .42, 4, cut=(.52, 1.12))
    panel('ragFront', 170, 40, [(.99, .112, .105, 1, 0), (.90, .160, .150, 1, 0), (.68, .175, .19, .85, .01), (.36, .18, .215, .62, .025)], 220, ['ragF'], 25, 3, .38, 2, cut=(1.1, .58))
    panel('ragHipL', 102, 40, [(.985, .125, .11, 1, 0), (.88, .180, .165, 1, 0), (.62, .215, .19, .75, .01)], 120, ['ragL', 'thigh_L'], 28, 2, .45, 2, cut=(.75, 1.15))
    panel('ragTail', -38, 21, [(.985, .118, .118, 1, 0), (.88, .178, .178, 1.05, 0), (.62, .215, .245, .95, -.005), (.33, .245, .33, .8, -.015), (.07, .26, .42, .55, -.02)], 190, ['tail'], 31, 2, .3, 3, cut=(.86, 1.0))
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
    P.add('shroud', sh, 400, bone=['chest', 'clavicle_L', 'shroud', 'flap'], power=4)

    nails = []
    for i, (u, deg, ln, tilt) in enumerate(((.93, 30, .25, (.1, .1, .35)), (.80, 44, .21, (.35, .2, .1)), (.73, 16, .17, (-.1, .5, 0)), (.86, -40, .19, (-.35, .1, .15)))):
        q = cast(TB, tr.at(u)[0], tr.pt(u, deg) - tr.at(u)[0], 0)
        d = unit(unit(tr.pt(u, deg) - tr.at(u)[0]) + np.array(tilt))
        nails.append(S.nail('nail', q + d * ln * .66, -d, ln, .026, seed=i, mat=M['nail']))
    P.add('nails', nails, 150, bone=['chest'], texel=1.1)

    # lank hair, all to one side
    st = []
    for i, (x, y, L, dx) in enumerate(((.05, .06, .20, .02), (.075, .03, .24, .012), (.082, -.012, .19, 0), (.0, .092, .19, .015), (-.045, .075, .17, -.01), (-.078, .03, .12, -.004))):
        top = cast(HB, hc, np.array([x * .9, y * .9, .030]), .002)
        mid = cast(HB, hc, np.array([x, y, .0]), .011)
        st.append(S.tube('lock', [top, mid, mid + (dx, .012, -L * .55), mid + (dx * 1.5, -.002, -L)], [(.011, .006), (.022, .010), (.016, .009), (.004, .003)], seg=8, sub=18, mat=M['hair']))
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
CLOTH = {'*': dict(stiffness=70, damping=9, gravity=.3, inertia=.6, floor=.03), 'rag': dict(stiffness=80, damping=9, gravity=.35, inertia=.5, collide=.09, floor=.09),
         'tail': dict(stiffness=52, damping=6.5, gravity=.30, inertia=.85, collide=.09, floor=.04), 'cord': dict(stiffness=45, damping=5.5, gravity=.55, inertia=.8, floor=.08), 'shroud': dict(stiffness=120, damping=15, gravity=.10, inertia=.22, floor=.03)}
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


RIG = SKIN = None                                                             # A.Rig of the armature and its bound mesh while clips are built


def aim(pose, blade, edge, lim=(55, 95, 40)):
    """Turn the right wrist (and forearm) so that the sickle points along `blade` and cuts towards `edge` (side, forward, up)."""
    c = A.Clip('aim', 1 / 30, [(0, pose)], base=STANCE)
    P = A.solve(RIG, c)[0]
    b, e = (unit(np.array([v[0], -v[1], v[2]], float)) for v in (blade, edge))
    best, step = None, np.array(lim) / 3
    mid = np.zeros(3)
    for _ in range(4):
        for i in range(-3, 4):
            for j in range(-3, 4):
                for k in range(-3, 4):
                    q = np.clip(mid + step * (i, j, k), -np.array(lim), lim)
                    RIG.fk(P, 'hand_R', q)
                    m = np.array(RIG.socket(P, 'Socket_RightHand'))[:3, :3]
                    v = 1.3 * m[:, 2] @ b + m[:, 0] @ e - .0012 * np.abs(q).sum()
                    if best is None or v > best[0]:
                        best = (v, q)
        mid, step = best[1], step / 3
    return {**pose, 'hand_R': tuple(best[1])}


def settle(pose, sfx, lim=(75, 80, 45)):
    """Turn a wrist so that the hand, and the sickle grown into it, lies as flat as it can on the floor and not under it."""
    P = A.solve(RIG, A.Clip('settle', 1 / 30, [(0, pose)], base=STANCE))[0]
    hand, more = 'hand' + sfx, 'fingers' + sfx
    grp = [(b, np.nonzero(SKIN.w[b] > .5)[0]) for b in (hand, more) if b in SKIN.w]
    best, mid, step = None, np.zeros(3), np.array(lim) / 3
    for _ in range(4):
        for q in np.array(np.meshgrid(*[np.arange(-3, 4)] * 3)).reshape(3, -1).T:
            q = np.clip(mid + step * q, -np.array(lim), lim)
            RIG.fk(P, hand, q)
            if more in SKIN.w:
                RIG.fk(P, more, pose.get(more, (0, 0, 0)))
            z = np.concatenate([(SKIN.p[i] @ (np.array(P[b]) @ SKIN.rest[b])[:3].T)[:, 2] for b, i in grp])
            v = 8 * max(0, .004 - z.min()) + max(0, z.max()) + .0004 * np.abs(q).sum()
            if best is None or v < best[0]:
                best = (v, q, z.min(), z.max())
        mid, step = best[1], step / 3
    mg.log('settle', sfx, 'z', np.round(best[2:], 2), 'wrist', np.round(best[1]))
    return {**pose, hand: tuple(best[1])}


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
        (0, dict(hips_pos=(-.03, -.04, -.12), hips=(9, -13, -4), chest=(9, 14, 7), upperarm_L=(-14, 0, -24), upperarm_R=(32, 0, -14), forearm_R=(36, 0, 0), head=(-10, 0, -4))),
        (.18, dict(hips_pos=(.065, -.04, -.18), hips=(14, -4, 8), spine=(9, 0, -5), chest=(15, 4, -9), head=(-6, 2, 10), upperarm_R=(24, 0, -8), forearm_R=(50, 0, 0))),
        (.34, dict(hips_pos=(.04, -.05, -.10), hips=(8, 3, 4), chest=(8, -4, -5))),
        (.5, dict(hips_pos=(.0, -.05, -.11), hips=(8, 10, 1), chest=(7, -15, -6), upperarm_L=(42, 0, -18), forearm_L=(44, 0, 0), upperarm_R=(-20, 0, -18), forearm_R=(18, 0, 0), head=(-12, 8, 4))),
        (.68, dict(hips_pos=(-.035, -.05, -.125), hips=(9, 3, -5), chest=(9, -4, 6), head=(-9, 4, 0))),
        (.84, dict(hips_pos=(-.03, -.05, -.085), hips=(8, -5, -4), chest=(8, 5, 6)))],
        loop=True, base=W, gait=dict(stride=1.1, lift=.075, duty=.64, width=1.25, heel=30, toe=10), overlap=.06, noise=.5)

    # run: thrown forward, both arms trail like broken wings, head up and hunting
    Q = {**STANCE, 'foot_L': (0, .03, 0, 0, 4), 'foot_R': (0, .03, 0, 0, 6), 'hips': (24, 0, 0), 'spine': (4, 0, 0), 'chest': (6, 0, 0), 'neck': (4, 0, 0), 'head': (-30, 0, 0),
         'upperarm_L': (-62, 0, -6), 'forearm_L': (16, 0, 0), 'hand_L': (-22, 0, 0), 'fingers_L': (-6, 0, 0), 'upperarm_R': (-54, 0, 2), 'forearm_R': (20, 0, 0), 'hand_R': (-10, 0, 0)}
    clip('run', .467, [
        (0, dict(hips_pos=(-.015, -.10, -.13), hips=(24, -18, -4), chest=(6, 21, 6), upperarm_L=(-86, 0, -4), forearm_L=(8, 0, 0), upperarm_R=(-26, 0, 6), forearm_R=(34, 0, 0), head=(-30, -5, -4))),
        (.17, dict(hips_pos=(.03, -.10, -.22), hips=(32, -6, 6), spine=(9, 0, 0), chest=(13, 8, -6), head=(-42, -2, 6))),
        (.41, dict(hips_pos=(.015, -.07, -.04), hips=(18, 12, 4), chest=(-3, -11, -4), head=(-20, 3, 2))),
        (.5, dict(hips_pos=(.015, -.10, -.12), hips=(24, 18, 4), chest=(6, -21, -6), upperarm_L=(-34, 0, 4), forearm_L=(30, 0, 0), upperarm_R=(-82, 0, -4), forearm_R=(10, 0, 0), head=(-30, 5, 4))),
        (.67, dict(hips_pos=(-.03, -.10, -.23), hips=(33, 6, -6), spine=(9, 0, 0), chest=(13, -8, 6), head=(-43, 2, -6))),
        (.91, dict(hips_pos=(-.015, -.07, -.04), hips=(18, -12, -4), chest=(-3, 11, 4), head=(-20, -3, -2)))],
        loop=True, base=Q, gait=dict(stride=2.15, lift=.24, duty=.36, width=.8, heel=62, toe=10), overlap=.045)

    # claw: rears up out of its crouch, sickle at the end of the long arm, and hangs there; then the whole body is thrown after the blade
    wind = dict(hips_pos=(-.05, -.17, -.04), hips=(-14, -20, 0), spine=(-16, -12, -4), chest=(-24, -24, -10), neck=(-4, 10, 0), head=(20, 34, 10),
                upperarm_R=(152, 0, 0, -26), forearm_R=(26, 0, 0), hand_R=(-10, 0, 0), upperarm_L=(64, 0, 0, 4), forearm_L=(20, 0, 0), hand_L=(-34, 0, 0), fingers_L=(-24, 0, 0),
                foot_L=(.04, .20, .07, 16, 0), foot_R=(-.09, -.24, 0, 0, 34))
    wind = aim(wind, (-.3, -.3, .9), (.8, .55, .1))              # the crescent turns its flat side to the camera
    coil = {**wind, 'hips_pos': (-.06, -.24, -.08), 'hips': (-18, -25, 0), 'chest': (-30, -32, -13), 'upperarm_R': (162, 0, 0, -34), 'forearm_R': (38, 0, 0), 'foot_L': (.04, .22, .10, 20, 0)}
    hitp = dict(hips_pos=(.02, .24, -.22), hips=(20, 4, 2), spine=(12, 2, 2), chest=(12, 6, 4), neck=(4, 0, 0), head=(-34, -6, 0),
                reach_R=(-.10, 1.06, .72), reach_w_R=1, upperarm_R=(112, 0, 0, 10), forearm_R=(10, 0, 0), hand_R=(-4, 0, 0), upperarm_L=(-34, 0, -6), forearm_L=(44, 0, 0), hand_L=(-10, 0, 0),
                foot_L=(.05, .46, 0, 0, 4), foot_R=(-.08, -.26, 0, -34, 26))
    hitp = aim(hitp, (.25, .85, .45), (.75, .15, -.6))
    over = {**hitp, 'hips_pos': (.05, .30, -.31), 'hips': (28, 26, 4), 'spine': (12, 10, 4), 'chest': (20, 30, 10), 'head': (-36, -40, -4), 'reach_R': (.46, .60, .30), 'upperarm_R': (92, 0, -6, 60), 'forearm_R': (24, 0, 0), 'hand_R': (22, 0, 0), 'upperarm_L': (-58, 0, 4)}
    over = aim(over, (.85, .25, .10), (.2, -.8, -.5))
    wind['reach_R'] = coil['reach_R'] = (-.75, .55, 1.0)
    wind['reach_w_R'] = coil['reach_w_R'] = 0
    clip('attack1', .9, [(0, dict(reach_R=(-.75, .55, 1.0), reach_w_R=0)), (.13, wind, 'out3'), (.32, coil, 'inout'), (.35, {**mix(coil, hitp, .4), 'foot_L': (.045, .34, .10, 12, 2)}, 'in'), (.389, hitp, 'linear'), (.46, over, 'out'),
                         (.60, {**over, 'hips_pos': (.05, .28, -.28), 'chest': (18, 27, 9), 'reach_R': (.44, .62, .33)}), (.78, {**mix(over, STANCE, .55), 'foot_L': (.055, .30, .06, 4, 6), 'reach_R': (.1, .62, .42), 'reach_w_R': .4}, 'inout'), (1, dict(reach_R=(-.2, .55, .45), reach_w_R=0), 'inout')],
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
    land = dict(hips_pos=(0, .06, -.40), hips=(44, 0, 0), spine=(12, 0, 0), chest=(14, 0, 0), neck=(0, 0, 0), head=(-48, 0, 0), upperarm_L=(122, 0, 0, 6), forearm_L=(12, 0, 0), hand_L=(16, 0, 0), fingers_L=(-10, 0, 0),
                upperarm_R=(120, 0, 0, 2), forearm_R=(12, 0, 0), hand_R=(-22, 0, 0), reach_L=(.26, .74, .08), reach_R=(-.24, .72, .13), reach_w_L=1, reach_w_R=1, foot_L=(.10, .20, 0, 0, 16), foot_R=(-.10, -.08, 0, -18, 24), leg_ik=1)
    land = settle(aim(land, (.35, .9, .12), (.7, .2, -.6)), '_L')
    land2 = {**land, 'hips_pos': (0, .02, -.43), 'hips': (49, 0, 0), 'chest': (16, 0, 0), 'head': (-40, 0, 0), 'reach_L': (.34, .78, .17), 'reach_R': (-.32, .76, .19)}
    nor = dict(reach_L=(.26, .74, .08), reach_R=(-.24, .72, .13), reach_w_L=0, reach_w_R=0)
    clip('special1', 1.44, [(0, nor), (.15, {**low, **nor}, 'out'), (.30, {**low2, **nor}), (.326, {**mix(low2, off, .45), **nor, 'leg_ik': 1}, 'in'), (.347, {**off, **nor}, 'linear'), (.46, {**apex, **nor}, 'out'), (.53, {**mix(apex, land, .35), **nor, 'hips_pos': (0, .10, .02), 'leg_ik': .5}, 'in'), (.583, land, 'linear'), (.64, land2, 'out'),
                            (.76, {**land, 'hips_pos': (0, .03, -.38), 'chest': (10, 6, 0), 'head': (-40, -8, 6), 'reach_L': (.31, .72, .12), 'reach_R': (-.29, .70, .18), 'reach_w_R': .6}, 'inout'), (1, nor, 'inout')],
         overlap=.02, noise=.6, events=attack_events(.5, .34, .6, ev('sfx_cue', .02, id='enemy.husk.windup', socket='Socket_Head'), ev('sfx_cue', .33, id='enemy.husk.attack', socket='Socket_Head'), ev('vfx_spawn', .583, id='impactring', socket='Socket_Ground'),
                                                     ev('footstep', .583, socket='Socket_Ground'), ev('footstep', .60, socket='Socket_Ground'), cancel=.78))

    rec = dict(hips_pos=(-.03, -.20, -.10), hips=(-10, -10, 4), spine=(-14, -8, 4), chest=(-24, -20, 10), neck=(-10, 0, 0), head=(26, -18, -16), upperarm_L=(56, 0, 14), forearm_L=(52, 0, 0), hand_L=(-30, 0, 0),
               upperarm_R=(34, 0, 22), forearm_R=(48, 0, 0), foot_R=(-.08, -.24, 0, 0, 20), foot_L=(.06, .10, .02, 14, 8))
    clip('hit', .3, [(0, mix(STANCE, rec, .35)), (.24, rec, 'out3'), (.5, {**mix(rec, STANCE, .25), 'chest': (-10, -16, 6)}), (1, {}, 'inout')], overlap=.015, springs={**CLOTH, '*': {**CLOTH['*'], 'inertia': .9}})

    # stunned: knees give, the head rolls on the rope
    Z = {**STANCE, 'hips_pos': (0, -.06, -.17), 'hips': (8, 0, 0), 'spine': (6, 0, 0), 'chest': (6, 0, 0), 'neck': (8, 0, 0), 'head': (8, 0, 0), 'upperarm_L': (20, 0, -34), 'forearm_L': (8, 0, 0), 'hand_L': (14, 0, 0), 'upperarm_R': (18, 0, -30),
         'forearm_R': (8, 0, 0), 'hand_R': (4, 0, 0), 'foot_L': (.09, .10, 0, 0, 2), 'foot_R': (-.08, -.12, 0, 0, 10)}
    clip('stun', 1.4, [(0, dict(hips_pos=(.08, -.04, -.17), hips=(6, 8, 8), chest=(4, 10, 12), head=(4, 14, 26))), (.25, dict(hips_pos=(.0, .04, -.20), hips=(15, 0, 0), chest=(13, 0, 0), head=(14, 0, 4), forearm_R=(30, 0, 0), upperarm_R=(30, 0, -26))),
                       (.5, dict(hips_pos=(-.08, -.05, -.16), hips=(6, -8, -8), chest=(4, -10, -12), head=(2, -14, -28))), (.75, dict(hips_pos=(0, -.14, -.13), hips=(-2, 0, 0), chest=(-7, 0, 0), head=(-12, 0, -6)))],
         loop=True, base=Z, overlap=.12, noise=.6)

    limp = {**CLOTH, 'shroud': dict(stiffness=60, damping=10, gravity=.85, inertia=.3, floor=.03)}

    # death: struck off its feet and thrown on its back
    fly = dict(hips_pos=(.04, -.22, -.18), hips=(-46, -14, 6), spine=(-10, 0, 0), chest=(-16, -10, 0), neck=(6, 0, 0), head=(34, 0, 0), upperarm_L=(78, 0, 6), forearm_L=(28, 0, 0), upperarm_R=(66, 0, 26), forearm_R=(40, 0, 0),
               leg_ik=0, thigh_L=(34, 0, 6), shin_L=(38, 0, 0), thigh_R=(12, 0, 14), shin_R=(66, 0, 0))
    down = dict(hips_pos=(.10, -.12, -.79), hips=(-86, -10, 4), spine=(-18, 0, 3), chest=(-26, 0, 5), neck=(-14, 0, 0), head=(-6, -34, 14), upperarm_L=(-14, -70, 38), forearm_L=(62, 0, 0), hand_L=(10, 0, 0), fingers_L=(34, 0, 0),
                upperarm_R=(-38, 0, 14), forearm_R=(14, 0, 0), hand_R=(0, 0, 0), leg_ik=0, thigh_L=(30, 12, 10), shin_L=(52, 0, 0), thigh_R=(10, 24, 20), shin_R=(18, 0, 0),
                reach_L=(.58, -.92, .07), reach_w_L=1, reach_R=(-.50, -.22, .08), reach_w_R=1)
    down = settle(settle(down, '_L'), '_R')
    bounce = {**down, 'hips': (-80, -10, 4), 'thigh_L': (46, 12, 12), 'shin_L': (62, 0, 0), 'thigh_R': (18, 20, 22), 'reach_L': (.60, -.84, .17), 'reach_R': (-.50, -.18, .14), 'head': (12, -20, 10)}
    air = dict(reach_L=(.55, -.60, .50), reach_R=(-.55, -.10, .50), reach_w_L=0, reach_w_R=0)
    clip('death', .75, [(0, {**mix(STANCE, rec, .5), **air}), (.10, {**rec, **air, 'hips_pos': (0, -.18, -.04), 'leg_ik': 1}, 'out'), (.26, {**fly, **air}, 'linear'), (.45, down, 'in'),
                        (.58, bounce, 'out'), (.76, down, 'in'), (1, down)],
         overlap=.02, springs=limp, events=[ev('sfx_cue', 0.02, id='enemy.husk.death', socket='Socket_Head'), ev('footstep', .45, socket='Socket_Ground')])

    # second death: the knees go, it catches itself on its hands, the arms give and it lies on its face
    stand = dict(reach_L=(.34, .42, .30), reach_R=(-.36, .34, .34), reach_w_L=0, reach_w_R=0)
    knee = dict(hips_pos=(.03, .02, -.44), hips=(14, 6, 6), spine=(16, 0, 4), chest=(16, 8, 6), neck=(16, 0, 0), head=(20, 10, 14), upperarm_L=(20, 0, -20), upperarm_R=(-10, 0, -10), forearm_L=(40, 0, 0), forearm_R=(20, 0, 0),
                leg_ik=0, thigh_L=(26, 0, 8), shin_L=(104, 0, 0), thigh_R=(12, 0, 10), shin_R=(94, 0, 0), foot_L=(0, 0, 0), foot_R=(0, 0, 0),
                reach_L=(.36, .52, .17), reach_R=(-.34, .42, .12), reach_w_L=1, reach_w_R=1)
    knee = settle(aim(knee, (-.45, .9, .08), (.85, .45, 0)), '_L')
    face = dict(hips_pos=(.24, -.10, -.72), hips=(78, 10, 6), spine=(-8, 0, 6), chest=(-16, 4, 6), neck=(-40, 0, 0), head=(-20, 40, 16), upperarm_L=(132, 0, 6), forearm_L=(26, 0, 0), hand_L=(-8, 0, 0), fingers_L=(20, 0, 0),
                upperarm_R=(-34, 0, 14), forearm_R=(8, 0, 0), hand_R=(0, 0, 0), leg_ik=0, thigh_L=(2, 40, 44), shin_L=(64, 0, 0), thigh_R=(-14, 0, 10), shin_R=(2, 0, 0), foot_L=(0, 0, 0), foot_R=(0, 0, 0),
                reach_L=(.62, .66, .09), reach_w_L=1, reach_R=(-.42, .26, .08), reach_w_R=1)
    face = settle(settle(face, '_L'), '_R')
    fall = {**mix(knee, face, .5), 'reach_L': (.50, .66, .13), 'reach_R': (-.40, .38, .12), 'reach_w_L': 1, 'reach_w_R': 1, 'leg_ik': 0}
    fall = settle(settle(fall, '_L'), '_R')
    clip('death2', .75, [(0, {**mix(STANCE, rec, .4), **stand}), (.10, {**mix(STANCE, rec, .6), **stand, 'leg_ik': 1}, 'out'), (.28, knee, 'in'), (.36, {**knee, 'hips_pos': (.08, .0, -.46), 'hips': (24, 8, 8), 'chest': (24, 8, 6)}, 'out'), (.47, fall, 'linear'), (.56, face, 'linear'),
                         (.67, {**face, 'hips': (74, 10, 6), 'chest': (-20, 4, 6), 'head': (-26, 38, 14)}, 'out'), (.80, face, 'in'), (1, face)],
         overlap=.03, events=[ev('sfx_cue', 0.02, id='enemy.husk.death', socket='Socket_Head'), ev('footstep', .28, socket='Socket_Ground'), ev('footstep', .56, socket='Socket_Ground')])

    # out of the grave: one claw, the sickle hooks the edge, then it drags the rest after itself
    under = dict(hips_pos=(0, -.05, -2.2), hips=(-4, 0, 0), spine=(-14, 0, 0), chest=(-24, 0, 0), neck=(-10, 0, 0), head=(-20, 0, 0), upperarm_L=(172, 0, 0, 0), forearm_L=(8, 0, 0), hand_L=(-20, 0, 0), fingers_L=(-20, 0, 0),
                 upperarm_R=(120, 0, 0, 0), forearm_R=(80, 0, 0), hand_R=(-20, 0, 0), leg_ik=0, thigh_L=(4, 0, 0), shin_L=(10, 0, 0), thigh_R=(-4, 0, 0), shin_R=(14, 0, 0), foot_L=(0, 0, 0), foot_R=(0, 0, 0))
    grab = {**under, 'hips_pos': (0, -.10, -.86), 'chest': (-14, 14, 0), 'head': (-34, 0, 0), 'upperarm_L': (118, 0, 0, 0), 'forearm_L': (56, 0, 0), 'hand_L': (24, 0, 0), 'upperarm_R': (150, 0, 0, -12), 'forearm_R': (40, 0, 0)}
    pull = {**under, 'hips_pos': (0, -.08, -.52), 'hips': (22, 0, 0), 'spine': (4, 0, 0), 'chest': (4, -14, 0), 'head': (-46, 0, 0), 'upperarm_L': (72, 0, 6, 0), 'forearm_L': (36, 0, 0), 'hand_L': (-34, 0, 0), 'upperarm_R': (92, 0, 0, 0), 'forearm_R': (30, 0, 0), 'hand_R': (30, 0, 0),
            'thigh_L': (74, 0, 10), 'shin_L': (90, 0, 0), 'thigh_R': (20, 0, 8), 'shin_R': (60, 0, 0)}
    rise = {**STANCE, 'hips_pos': (0, .02, -.40), 'hips': (38, 0, 0), 'chest': (12, 0, 0), 'head': (-46, 0, 0), 'upperarm_L': (52, 0, 0, 4), 'forearm_L': (18, 0, 0), 'upperarm_R': (84, 0, 4, 0), 'forearm_R': (24, 0, 0), 'hand_R': (10, 0, 0), 'leg_ik': 1, 'foot_L': (.08, .16, 0, 0, 14), 'foot_R': (-.08, -.16, 0, -10, 20)}
    clip('spawn', .9, [(0, under), (.18, {**under, 'hips_pos': (0, -.06, -1.52)}, 'out'), (.36, grab, 'inout'), (.56, pull, 'inout'), (.76, rise, 'inout'), (.86, {**rise, 'hips_pos': (0, -.04, -.26), 'chest': (-6, 10, 6), 'head': (-30, -20, -10)}, 'out'), (1, {}, 'inout')],
         overlap=.02, springs={k: {**v, 'floor': -9, 'inertia': .25} for k, v in CLOTH.items()}, events=[ev('sfx_cue', .02, id='enemy.emerge', socket='Socket_Ground'), ev('vfx_spawn', .08, id='gravespawn', socket='Socket_Ground'), ev('sfx_cue', .62, id='enemy.husk.voice', socket='Socket_Head')])
    return out


class Skin:
    """The bound mesh in numpy: lowest point per frame without a depsgraph."""

    def __init__(self, arm, lo, skip=('rag', 'cord', 'fray', 'shroud')):
        import json
        self.p = np.column_stack([co(lo), np.ones(len(lo.data.vertices))])
        part = get_attr(lo, 'mg_part')
        names = [m['name'] for m in json.loads(lo['mg_parts'])]
        self.part, self.names = part, names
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


def foot_report(sk, c, fr):
    """Planted feet of a gait: speed of the sole against the ground that passes under it, in metres per second."""
    v, out = c.stride / c.duration, []
    for sfx in ('_L', '_R'):
        i = np.nonzero((sk.part == sk.names.index('leg' + sfx)) & (sk.p[:, 2] < .03))[0]
        q = np.array([sk.verts(P)[i] for P in fr])
        on = (q[1:, :, 2] < .02) & (q[:-1, :, 2] < .02)                 # touches the floor in two frames
        slip = np.linalg.norm((np.diff(q, axis=0) * 30 - (0, v, 0))[..., :2], axis=2)
        out.append(f"{sfx[1]}: down {int(on.any(1).sum())}/{len(fr) - 1} frames, slip mean {slip[on].mean() if on.any() else 9:.2f} max {max([np.median(s[o]) for s, o in zip(slip, on) if o.any()] or [9]):.2f}, sole {q[..., 2].min(1).min():.3f} .. {q[..., 2].min(1).max():.3f}")
    mg.log(f'{c.name}: ground {v:.2f} m/s;', '; '.join(out))


def drape(Rg, fr, loop, lo=-25, hi=52, pace=16):
    """The front of the shroud hangs plumb from the collar while the chest leans, and lies on the ribs (hi, degrees) when the husk is thrown on its back."""
    back = Rg.rest['chest'].to_3x3().inverted()
    want = []
    for P in fr:
        g = (P['chest'].to_3x3() @ back).inverted() @ Vector((0, 0, -1))
        a = math.degrees(math.atan2(g.y, -g.z))
        want.append(min(max(a + 360 if a < -110 else a, lo), hi))
    a = want[0]
    for lap in range(2 if loop else 1):
        for P, w in zip(fr, want):
            a += (w - a) * (1 - math.exp(-pace / 30))
            for b in np.arange(a, max(a, hi + 25) + 4, 4.0):           # a chest that drops on the floor folds it in under the ribs
                M = Rg.fk(P, 'flap', (float(b), 0, 0))
                if (M @ (Rg.rest['flap'].inverted() @ Rg.tail['flap'])).z > .03:
                    break


def lay(Rg, fr, chains, t0, t1, floor=.03, rise=.3):
    """Cloth under a body that lies on its back: from t0 to t1 the chains leave their springs and stretch along the back, over the floor."""
    for P, k in zip(fr, sm(t0, t1, np.linspace(0, 1, len(fr)))):
        if k <= 0:
            continue
        for c in chains:
            for b in [b for b in Rg.order if Rg.t[b]['chain'] == c]:
                M = Rg.carry(P, b)
                o, L = M.translation.copy(), (Rg.tail[b] - Rg.head[b]).length
                d = (M.to_3x3() @ Rg.rest[b].to_3x3().inverted() @ Rg.dir[b]).normalized()
                dz = min(max((floor - o.z) / L, -1), rise)
                if d.z < dz:
                    d = Vector((d.x, d.y, 0)).normalized() * math.sqrt(1 - dz * dz) + Vector((0, 0, dz))
                old = (M.to_3x3() @ Rg.rest[b].to_3x3().inverted() @ Rg.dir[b]).normalized()
                q = old.rotation_difference(d) @ M.to_quaternion()
                q = P[b].to_quaternion().slerp(q, float(k))
                P[b] = Matrix.Translation(o) @ q.to_matrix().to_4x4()


def shift(fr, move):
    """Moves whole poses. The root stays: only the hips carry a location in the file, and it is relative to the root."""
    for P, d in zip(fr, move):
        for b in P:
            if b != 'root':
                P[b].translation += Vector(d)


def write_grounded(arm, lo, cl):
    """Deaths rest exactly on the floor: the whole body moves up or down by its lowest point once it has fallen."""
    sk = Skin(arm, lo)
    Rg = A.Rig(arm)
    for c in cl:
        fr = A.solve(Rg, c)
        claw = A._Track(c, 'fingers_L', (0, 0, 0))                     # hand IK leaves bones below the hand where they were
        for k, P in enumerate(fr):
            Rg.fk(P, 'fingers_L', claw(k / (len(fr) - 1)))
        drape(Rg, fr, c.loop)
        z = np.array([sk.verts(P)[sk.body, 2].min() for P in fr])
        if c.name in ('death', 'death2'):
            t = np.linspace(0, 1, len(fr))
            free = sm(.25, .5, t)                                      # airborne first, on the floor from half-way
            dz = np.where(z < -.012, -.012 - z, (-.012 - z) * free)
            mg.log(c.name, 'lift per frame', np.round(dz, 2))
            shift(fr, [(0, 0, d) for d in dz])
            drape(Rg, fr, False)
            if c.name == 'death':
                lay(Rg, fr, ('shroud', 'cord'), .24, .42)
                lay(Rg, fr, ('ragB',), .24, .42, .11, .7)
            q = sk.verts(fr[-1])[:, :2]                                # and lies within a metre or so of the spot where it was killed
            c0 = np.zeros(2)
            for _ in range(400):
                e = q - c0
                r = np.linalg.norm(e, axis=1)
                if r.max() < 1.02:
                    break
                c0 += e[r.argmax()] * .01
            shift(fr, [(-c0[0] * k, -c0[1] * k, 0) for k in sm(.1, .45, t)])
            low = [sk.verts(P)[:, 2] for P in fr]
            mg.log(c.name, 'lowest of all', *(f'{v.min():.2f}:{sk.names[sk.part[int(v.argmin())]]}' for v in low))
            v = sk.verts(fr[-1])
            mg.log(c.name, 'joints (side, forward, up)', *(f'{b} {fr[-1][b].translation.x:.2f},{-fr[-1][b].translation.y:.2f},{fr[-1][b].translation.z:.2f};' for b in ('hips', 'chest', 'head', 'upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'hand_R', 'shin_L', 'foot_L', 'shin_R', 'foot_R')))
            who = lambda i: self_names[sk.part[i]]
            self_names = sk.names
            mg.log(c.name, 'low', who(int(np.argmin(np.where(sk.body, v[:, 2], 9)))), 'high', who(int(np.argmax(v[:, 2]))), 'box', np.round([v[:, 0].min(), v[:, 0].max(), -v[:, 1].max(), -v[:, 1].min()], 2), 'rests: top', round(float(v[:, 2].max()), 2), 'reach', round(float(np.linalg.norm(v[:, :2], axis=1).max()), 2), 'lifted', np.round(dz[-1], 3), 'moved', c0.round(2), 'hands', *(np.round(fr[-1][b].translation.z, 2) for b in ('hand_L', 'hand_R')))
        elif c.name != 'spawn':
            k = int(z.argmin())
            v = np.where(sk.body, sk.verts(fr[k])[:, 2], 9)
            mg.log(f'{c.name}: lowest point {z.min():.3f} ({sk.names[sk.part[int(v.argmin())]]} at {k / (len(fr) - 1):.2f}) .. {z.max():.3f}')
        if c.gait:
            foot_report(sk, c, fr)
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
    B._principled(lo.data.materials[0]).inputs['Emission Strength'].default_value = EMBER
    R.bind(lo, arm)
    follow(arm, lo, ['ropeA', 'ropeB', 'nails', 'knot'], ['trunk'])
    t = R.table(arm)
    g, x, z = grip_frame(t)
    d = unit(R.J(t, 'hand_L', 1) - R.J(t, 'hand_L'))
    global RIG, SKIN
    R.sockets(arm, right=dict(loc=g, along=z, edge=x), left=dict(loc=R.J(t, 'hand_L', .75) + np.array([-.707, 0, -.707]) * .03, along=(0, -1, 0), edge=d))
    RIG, SKIN = A.Rig(arm), Skin(arm, lo)
    cl = write_grounded(arm, lo, clips())
    OUT.mkdir(parents=True, exist_ok=True)
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=1.55, max_tris=8000, events_path=OUT / 'anim-events.json')


def on_cpu():
    """Eevee takes the GPU that the desktop needs: the same preview scenes, rendered by Cycles on half of the CPU."""
    make = V._scene

    def scene(name, w, h, samples=24, transparent=False):
        half = B.cycles().render.threads
        sc = make(name, w, h, samples, transparent)
        sc.render.engine, sc.render.threads_mode, sc.render.threads = 'CYCLES', 'FIXED', half
        c = sc.cycles
        c.device, c.samples, c.use_adaptive_sampling, c.max_bounces = 'CPU', 10, False, 1
        c.use_denoising, c.denoiser, c.denoising_use_gpu = True, 'OPENIMAGEDENOISE', False
        return sc
    V._scene = scene


def preview():
    on_cpu()
    V.sheet(OUT / f'{ID}.glb', WORK / 'sheet.png', clips=['idle'])


PHASES = dict(attack1=[.07, .13, .22, .31, .345, .389, .46, .6, .78, .92], special1=[.08, .15, .30, .347, .40, .46, .53, .583, .64, .80], hit=[.1, .24, .5, .75, .9], death=[.12, .22, .32, .45, .55, .62, .68, .78, .88, 1],
              death2=[.1, .25, .36, .46, .58, .65, .7, .8, .92, 1], spawn=[0, .12, .2, .28, .36, .46, .56, .66, .76, .88], run=[i / 10 for i in range(10)], walk=[i / 10 for i in range(10)], stun=[i / 5 for i in range(5)], idle=[0, .16, .285, .52, .69])


def poses(yaw=35, cell=(320, 380), view=3.1, cols=5):
    """Strips at the scale and pitch of the game, five phases to a row; arguments: clip names and yaw=..."""
    args = mg.util.args()
    want = [a for a in args if a in PHASES] or list(PHASES)
    yaw = float(next((a[4:] for a in args if a.startswith('yaw=')), yaw))
    on_cpu()
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    cells = [(c, f) for c in want for f in PHASES[c]]
    p = math.radians(V.PITCH)
    w, h = cell
    rows = []
    for r in range(0, len(cells), cols):
        row = cells[r:r + cols]
        sc = V._scene(f'row{r}', w * cols, h)
        V._rig_lights(sc)
        V._ground(sc)
        for i, (c, f) in enumerate(row):
            V._pose(arm, c, f)
            x = (i - (cols - 1) / 2) * view * w / h
            V._put(sc, V._snap(ms), x, yaw)
            V._label(sc, f'{c} {f:g}', Vector((x - view * .40, 0, .8)) + Vector((0, math.sin(p), math.cos(p))) * view * .4 + Vector((0, -math.cos(p), math.sin(p))) * 5, view * .055, V.PITCH)
        V._camera(sc, (0, 0, .8), ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / f'strip_{"_".join(want[:4])}{"" if yaw == 35 else f"_{yaw:g}"}.png')


def glow():
    """The wind-up as the game shows it: emission times five."""
    on_cpu()
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    b = B._principled(ms[0].data.materials[0])
    b.inputs['Emission Strength'].default_value *= 5
    for y in (35, -145):
        V.sheet([arm] + ms, WORK / f'glow_{y % 360}.png', clips=['attack1'], phases=[.1, .19, .3, .389], yaw=y, with_turn=False, with_game=False)


if __name__ == '__main__':
    mg.run(dict(high=high, bake=bake, rig=rig, preview=preview, poses=poses, glow=glow), WORK)
