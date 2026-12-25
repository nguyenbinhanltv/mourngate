"""Skeleton, sockets and clips of the coffinwright (wright.py is the model). Here everything is in metres.

He has two ordinary arms: a pose says where the hands are, the arms follow. Channels beside the bones, places as (out to that side, forward, up):
gp, gd   right fist and the way from it to the head of the maul; gg 1 = the head rests on the floor; gn = normal of the plane it swings in; gr = roll about the haft
lp, ld, ln   left palm, the way of its fingers, the way it looks; pick 1 = it holds the loose nail; two 1 = it holds the haft lg metres from the fist
box      the box slides (towards the head end, off the back, to his left); bw 1 = it has left his back and lies at bp = (left, forward, up, pitch, yaw, roll)
Bones that a pose may turn directly: lid_L / lid_R (x = open), reel (x), coffin (tips over his head, yaw, roll).
"""
import math
from types import SimpleNamespace

import bpy
import cantor_anim as CA
import numpy as np
from cantor_anim import Skin, boom, cue, ev, frame, ride, thud
from mathutils import Euler, Matrix, Quaternion, Vector

import mg
from mg import animate as A, bake as B, export as X, preview as V, rig as R
from mg.util import co, get_attr, set_co, smoothstep as sm, unit

FWD, UP, LEFT = A.FWD, A.UP, A.LEFT
C = None                                                       # the module wright.py
REST = SimpleNamespace()                                       # hands, maul and box in the rest pose
EXTRA = dict(gp=(1.18, 1.44, .80), gd=(-.27, 1, -.2), gg=1.0, gn=(1, 0, 0), gr=62.0, eR=(.75, -.45, .1), lp=(1.04, 1.92, 1.40), ld=(-.10, .93, -.36), ln=(-.10, -.25, -1), eL=(.75, -.40, .2), pick=0.0, two=0.0, lg=-.62,
             box=(0, 0, 0), bw=0.0, bp=(0, 0, 0, 0, 0, 0), look=1.0, shake=0.0)


class Act(A.Clip):
    """Clip with the channels of EXTRA. post(Rg, clip, frames) runs last."""

    def __init__(self, *a, post=None, **k):
        super().__init__(*a, **k)
        full = [(t, {**EXTRA, **p}, e) for t, p, e in self.keys]
        self.x = SimpleNamespace(keys=full, loop=self.loop)
        self.keys = [(t, {b: v for b, v in p.items() if b not in EXTRA}, e) for t, p, e in full]
        self.post, self.short = post, {'_L': 0.0, '_R': 0.0}

    def track(self, name):
        return A._Track(self.x, name, EXTRA[name])


# --- solvers ---------------------------------------------------------------------------------------------------------
def kids(Rg, b):
    out = [b]
    for c in Rg.order:
        if Rg.t[c]['parent'] in out and not Rg.t[c]['chain']:
            out.append(c)
    return out


def move(Rg, P, b, M):
    """Bone b goes to M and takes what hangs on it along (the chains are simulated later)."""
    D = M @ P[b].inverted()
    for c in kids(Rg, b):
        P[c] = D @ P[c]


def turn_of(Rg, P, b):
    return P[b].to_3x3() @ Rg.rest[b].to_3x3().inverted()


def carry_box(Rg, clip, frames):
    slide, w, at = clip.track('box'), clip.track('bw'), clip.track('bp')
    for f, P in enumerate(frames):
        t = f / (len(frames) - 1)
        v = slide(t)
        Q = turn_of(Rg, P, 'coffin')
        M = Matrix.Translation(Q @ (Vector(-C.BS) * float(v[0]) + Vector(C.BN) * float(v[1]) + LEFT * float(v[2]))) @ P['coffin']
        k = min(max(float(w(t)[0]), 0), 1)
        if k > 0:
            D = M @ Rg.rest['coffin'].inverted()
            a, b = np.array(D.to_3x3().to_euler('XYZ')), at(t)
            goal = np.radians([C.TILT - b[3], b[5], b[4]])
            a = a + (goal - a) * k
            p = (D @ REST.mid).lerp(Vector((b[0], -b[1], b[2])), k)
            T = Euler(a, 'XYZ').to_matrix()
            M = Matrix.Translation(p - T @ REST.mid) @ T.to_4x4() @ Rg.rest['coffin']
        move(Rg, P, 'coffin', M)


def stare(Rg, clip, frames):
    """However deep he bends, the mask stays turned up to the hero and to the camera (look 0 = the head hangs)."""
    tr, N = clip.track('look'), len(frames) - 1
    face = Vector((0, -math.cos(math.radians(C.HEAD_UP)), math.sin(math.radians(C.HEAD_UP))))
    for f, P in enumerate(frames):
        w = min(max(float(tr(f / N)[0]), 0), 1)
        Q = turn_of(Rg, P, 'head')
        up = math.degrees(math.asin(max(-1, min(1, (Q @ face).z))))
        a = min(max(24 - up, 0), 66)
        a = a * w * (a / (a + 5))
        if a < .1:
            continue
        side = Q @ LEFT
        side = Vector((side.x, side.y, 0)).normalized()
        for b, k in (('neck', .4), ('head', .6)):
            o = P[b].translation.copy()
            move(Rg, P, b, Matrix.Translation(o) @ (Quaternion(side, -math.radians(a * k)).to_matrix() @ P[b].to_3x3()).to_4x4())


def grab(Rg, P, s, p, axis, w, pole, mem, bend=66):
    """Fist s closes at p round something that runs along `axis` (thumb side): the forearm rolls first, the wrist bends for the rest. Returns where it really is."""
    up, fo, ha = 'upperarm' + s, 'forearm' + s, 'hand' + s
    old = {b: P[b].copy() for b in (up, fo, ha)}
    g0, h0, a0 = REST.grip[s], Rg.head[ha], REST.thumb[s]
    wrist, ang = p.copy(), mem[s]
    for _ in range(6):
        Rg.two_bone(P, up, fo, wrist, pole)
        Q = turn_of(Rg, P, fo)
        f = (Q @ Rg.dir[fo]).normalized()
        a = Q @ a0
        pa, pd = a - f * a.dot(f), axis - f * axis.dot(f)
        x = math.atan2(f.dot(pa.cross(pd)), pa.dot(pd)) if pd.length > 1e-3 and pa.length > 1e-3 else mem[s]
        x += round((mem[s] - x) / (2 * math.pi)) * 2 * math.pi
        x = max(-2.4, min(2.4, x))
        ang = mem[s] + (x - mem[s]) * min(1, pd.length / .4)               # no roll to be read from a haft that runs along the forearm
        Q2 = Quaternion(f, ang).to_matrix() @ Q
        q = (Q2 @ a0).rotation_difference(axis)
        if q.angle > math.radians(bend):
            q = Quaternion(q.axis, math.radians(bend))
        T = q.to_matrix() @ Q2
        wrist = p - T @ (g0 - h0)
    mem[s] = ang
    M = (Quaternion(f, ang * .5).to_matrix() @ P[fo].to_3x3()).to_4x4()
    M.translation = P[fo].translation
    P[fo] = M
    set_hand(Rg, P, s, old, T, w)
    D = P[ha] @ Rg.rest[ha].inverted()
    return D @ g0


def set_hand(Rg, P, s, old, T, w):
    up, fo, ha = 'upperarm' + s, 'forearm' + s, 'hand' + s
    M = (T @ Rg.rest[ha].to_3x3()).to_4x4()
    M.translation = P[fo] @ (Rg.rest[fo].inverted() @ Rg.head[ha])
    new = {up: P[up], fo: P[fo], ha: M}
    if w < .999:
        for b in (up, fo):
            q = old[b].to_quaternion().slerp(new[b].to_quaternion(), w)
            P[b] = Matrix.Translation(Rg.carry(P, b).translation) @ q.to_matrix().to_4x4()
        q = old[ha].to_quaternion().slerp(M.to_quaternion(), w)
        M = Matrix.Translation(P[fo] @ (Rg.rest[fo].inverted() @ Rg.head[ha])) @ q.to_matrix().to_4x4()
    P[ha] = old[ha]
    move(Rg, P, ha, M)


def reach(Rg, P, s, p, d, n, pole):
    """Open hand at p, fingers along d, palm looking along n."""
    up, fo, ha = 'upperarm' + s, 'forearm' + s, 'hand' + s
    old = {b: P[b].copy() for b in (up, fo, ha)}
    T = frame(d, n) @ frame(REST.way[s], REST.look[s]).transposed()
    Rg.two_bone(P, up, fo, p - T @ (REST.grip[s] - Rg.head[ha]), pole)
    Q = turn_of(Rg, P, fo)
    q = (T @ Q.inverted()).to_quaternion()
    if q.angle > math.radians(88):                                          # a wrist does not go farther than this
        q = Quaternion(q.axis, math.radians(88))
        T = q.to_matrix() @ Q
        Rg.two_bone(P, up, fo, p - T @ (REST.grip[s] - Rg.head[ha]), pole)
        Q = turn_of(Rg, P, fo)
        q = (T @ Q.inverted()).to_quaternion()
    f = (Q @ Rg.dir[fo]).normalized()
    tw = 2 * math.atan2(Vector((q.x, q.y, q.z)).dot(f), q.w)
    tw = (tw + math.pi) % (2 * math.pi) - math.pi
    M = (Quaternion(f, tw * .5).to_matrix() @ P[fo].to_3x3()).to_4x4()
    M.translation = P[fo].translation
    P[fo] = M
    set_hand(Rg, P, s, old, T, 1)
    return P[ha] @ (Rg.rest[ha].inverted() @ REST.grip[s])


def maul_turn(d, n, roll):
    """Rotation of the maul from rest: haft along d, its faces in the plane with the normal n, then rolled."""
    x = n.cross(d)
    x = x.normalized() if x.length > 1e-3 else d.orthogonal().normalized()
    x = Quaternion(d, math.radians(roll)) @ x
    return Matrix((x, d.cross(x), d)).transposed() @ REST.maul.transposed()


def on_floor(p, d, n, roll, gg):
    """The haft tips until the head touches the floor (gg 1), and never lets it sink into it."""
    for _ in range(5):
        T = maul_turn(d, n, roll)
        low = p.z + float((REST.head @ np.array(T).T)[:, 2].min())
        dz = -low * gg if low > 0 else -low
        if abs(dz) < .004:
            break
        z = max(-.97, min(.97, d.z + dz / REST.long))
        h = Vector((d.x, d.y, 0))
        h = h.normalized() if h.length > 1e-3 else FWD
        d = h * math.sqrt(1 - z * z) + UP * z
    return d


def arms(Rg, clip, frames):
    tr = {k: clip.track(k) for k in EXTRA}
    N, mem = len(frames) - 1, {'_L': 0.0, '_R': 0.0}
    v3 = lambda v, m=1: Vector((float(v[0]) * m, -float(v[1]), float(v[2])))
    for lap in range(2 if clip.loop else 1):
        for f, src in enumerate(frames):
            P = dict(src) if clip.loop and not lap else src
            t = f / N
            g = lambda k: tr[k](t)
            num = lambda k: float(np.clip(g(k)[0], 0, 1))
            chest = turn_of(Rg, P, 'chest')
            jit = float(g('shake')[0])
            j = Vector((math.sin(f * 2.1), math.sin(f * 2.7 + 2), math.sin(f * 1.9 + 4))) * jit
            p, d = v3(g('gp'), -1) + j, v3(g('gd'), -1).normalized()
            n, roll = v3(g('gn')).normalized(), float(g('gr')[0])
            d = on_floor(p, d, n, roll, num('gg'))
            at = grab(Rg, P, '_R', p, d, 1, chest @ v3(g('eR'), -1), mem)
            clip.short['_R'] = max(clip.short['_R'], (at - p).length)
            d = on_floor(at, d, n, roll, num('gg'))
            M = (maul_turn(d, n, roll) @ Rg.rest['maul'].to_3x3()).to_4x4()
            M.translation = at
            P['maul'] = M
            two, pick = num('two'), num('pick')
            q, dl, nl = v3(g('lp')) + j, v3(g('ld')).normalized(), v3(g('ln')).normalized()
            if pick > 0:
                D = P['nail'] @ Rg.rest['nail'].inverted()
                q = q.lerp(D @ REST.pick, pick)
            pole = chest @ v3(g('eL'))
            if two > .001:
                old = {b: P[b].copy() for b in kids(Rg, 'upperarm_L')}
                reach(Rg, P, '_L', q, dl, nl, pole)
                grab(Rg, P, '_L', at + d * float(g('lg')[0]), d, two, pole, mem)
                c = P['fingers_L']
                P['fingers_L'] = Matrix.Translation(c.translation) @ (Quaternion((P['hand_L'].to_3x3() @ Rg.rest['hand_L'].to_3x3().inverted() @ REST.way['_L']).cross(turn_of(Rg, P, 'hand_L') @ REST.look['_L']).normalized(), math.radians(72 * two)).to_matrix() @ c.to_3x3()).to_4x4()
            else:
                mem['_L'] = 0.0
                got = reach(Rg, P, '_L', q, dl, nl, pole)
                clip.short['_L'] = max(clip.short['_L'], (got - q).length)
    if clip.loop:
        for b in kids(Rg, 'upperarm_L') + kids(Rg, 'upperarm_R'):
            frames[N][b] = frames[0][b].copy()


_soft = CA._soft                                                       # A._springs as it was before cantor_anim replaced it


def springs(Rg, clip, frames):
    """Replaces A._springs: the box, the face, the hands, then all that hangs."""
    if not isinstance(clip, Act):
        return _soft(Rg, clip, frames)
    carry_box(Rg, clip, frames)
    stare(Rg, clip, frames)
    arms(Rg, clip, frames)
    if clip.post:
        clip.post(Rg, clip, frames)
    _soft(Rg, clip, frames)


A._springs = springs


def thrown(grab_, throw, back):
    """The loose nail: in his fist from grab_ on, flies out of the picture at `throw`, lies in the closed box until it stands in the sheaf again."""
    def post(Rg, clip, frames):
        N = len(frames) - 1
        a, b, c = (round(x * N) for x in (grab_, throw, back))
        for f, P in enumerate(frames):
            D = P['coffin'] @ Rg.rest['coffin'].inverted()
            if a <= f <= b:
                # out of the sheaf into the palm, and upright like a torch until it leaves the fingers
                k = float(sm(a - 1, a + 4, f))
                palm = P['hand_L'] @ (Rg.rest['hand_L'].inverted() @ REST.grip['_L'])
                up = (D.to_3x3() @ Rg.dir['nail']).normalized().lerp(Vector((.10, -.22, 1)).normalized(), k).normalized()
                T = Rg.dir['nail'].rotation_difference(up).to_matrix()
                P['nail'] = Matrix.Translation(palm - T @ REST.pick) @ T.to_4x4() @ Rg.rest['nail']
            elif b < f < c:
                if f - b <= 7:
                    d = f - b
                    M = frames[b]['nail'].copy()
                    q = Quaternion(LEFT, math.radians(-4 * d))
                    P['nail'] = Matrix.Translation(M.translation + Vector((0, -.35 * d, 1.1 * d + .42 * d * d))) @ (q @ M.to_quaternion()).to_matrix().to_4x4()
                else:                                                       # nobody looks into the box now
                    r = Rg.rest['nail']
                    turn = (Rg.dir['nail']).rotation_difference(Vector(C.BS))
                    P['nail'] = D @ Matrix.Translation(Vector(C.cw(0, .45, .10)) * C.UNIT) @ (turn @ r.to_quaternion()).to_matrix().to_4x4()
    return post


# --- clips -----------------------------------------------------------------------------------------------------------
STANCE = dict(hips_pos=(0, 0, -.06), hips=(0, 0, 0), spine=(1, 0, 1), chest=(0, 3, 0), neck=(-3, 0, 0), head=(-4, 6, 8), foot_L=(.06, .34, 0, 0, 10), foot_R=(.0, -.26, 0, 0, 16))
CLOTH = {'*': dict(stiffness=45, damping=6, gravity=.4, inertia=.55, floor=.08),
         'apron': dict(stiffness=46, damping=6.5, gravity=.35, inertia=.45, floor=.10, collide=.24),
         'rag': dict(stiffness=40, damping=5, gravity=.75, inertia=.6, floor=.06),
         'shroud': dict(stiffness=34, damping=4.5, gravity=.90, inertia=.65, floor=.06),
         'sheaf': dict(stiffness=420, damping=9, gravity=0, inertia=.30, floor=-99),
         'plumb': dict(stiffness=30, damping=1.6, gravity=.97, inertia=.9, floor=.10),
         'cord': dict(stiffness=28, damping=2.6, gravity=.95, inertia=.8, floor=.06),
         'bell': dict(stiffness=40, damping=1.8, gravity=.96, inertia=.9, floor=.10)}


def cloth(calm=0.0, **k):
    """CLOTH with changes. calm: wind from behind; sacking hardly streams at the speed that A._springs assumes for a cape."""
    w = dict(wind=(0, calm, 0)) if calm else {}
    return {n: {**v, **w, **k.get('all', {}), **k.get(n, {})} for n, v in CLOTH.items()}


def mix(a, b, f):
    """Pose between a and b; channels that one of them does not name stand as in the stance."""
    out = {}
    for k in {**a, **b}:
        d = STANCE.get(k, EXTRA.get(k, 1.0 if k == 'leg_ik' else (0, 0, 0)))
        x, y = np.atleast_1d(np.asarray(a.get(k, d), float)), np.atleast_1d(np.asarray(b.get(k, d), float))
        n = max(len(x), len(y))
        v = np.pad(x, (0, n - len(x))) * (1 - f) + np.pad(y, (0, n - len(y))) * f
        out[k] = float(v[0]) if n == 1 else tuple(v)
    return out


MAUL, HANDL, GROUND, LID, HEAD = 'Socket_RightHand', 'Socket_LeftHand', 'Socket_Ground', 'Socket_Chest', 'Socket_Head'


def attack(windup, active, recover, *more, cancel=.78):
    T = windup + active + recover
    return [ev('hit_start', windup / T), ev('hit_end', (windup + active) / T), ev('cancel_window', cancel, end=1.0), *more]


OPEN = dict(lid_L=(146, 0, 0), lid_R=(132, 0, 0))
# on his knees, the box open on his back, the head hanging between his arms
KNEEL = dict(look=.25, hips_pos=(0, .10, -.98), hips=(-3, 0, 0), spine=(5, 0, 1), chest=(4, 0, 1), neck=(8, 0, 0), head=(10, 4, 10), foot_L=(.10, -.62, .06, -52, 8), foot_R=(.10, -.78, .06, -56, 10),
             gp=(1.55, 1.55, .36), gd=(.45, .9, -.1), gr=80, lp=(1.00, 1.75, .16), ld=(.25, .95, -.10), ln=(0, -.1, -1), eL=(.9, .1, .3), eR=(.9, -.1, .3), **OPEN)


def clips():
    out = []

    def clip(name, sec, keys, **k):
        k.setdefault('base', STANCE)
        k.setdefault('springs', CLOTH)
        out.append(Act(name, sec, keys, **k))
        return out[-1]

    # he does not see: the head turns from ear to ear, the left hand feels the air, once he shifts the weight of the box
    clip('idle', 3.2, [
        (0, dict(hips_pos=(.02, 0, -.10), head=(-4, 10, 10), chest=(1, 3, 1))),
        (.22, dict(hips_pos=(-.03, .02, -.05), spine=(-1, 0, -1), chest=(-2, 6, -1), neck=(-4, 8, 0), head=(-6, 26, -12), lp=(1.25, 2.02, 1.50), ld=(.12, .95, -.10))),
        (.40, dict(hips_pos=(-.04, .02, -.06), spine=(-1, 0, -1), chest=(-2, 6, -1), neck=(-4, 9, 0), head=(-6, 28, -16), lp=(1.30, 2.00, 1.42), ld=(.18, .95, -.25))),
        (.62, dict(hips_pos=(.03, -.02, -.12), spine=(2, 0, 1), chest=(2, -2, 1), neck=(-2, -10, 0), head=(-4, -24, 16), lp=(.95, 1.96, 1.30), ld=(-.25, .92, -.30))),
        (.80, dict(hips_pos=(.04, -.02, -.13), spine=(2, 0, 1), chest=(2, -3, 1), neck=(-2, -11, 0), head=(-4, -26, 20), lp=(.92, 1.92, 1.22), ld=(-.28, .92, -.36)))],
        loop=True, overlap=.12, noise=.45, events=[])

    # short steps under a heavy box; the maul taps the floor from side to side like the stick of a blind man
    st = 3.0
    tap = lambda x, y, z=.86, g=0.0: dict(gp=(x, 1.30, z), gd=(y, 1, -.18), gg=g)
    clip('walk', 1.0, [
        (0, dict(hips_pos=(.09, .06, -.20), hips=(3, 6, 4), spine=(2, -4, -2), chest=(2, -5, -4), neck=(-2, 2, 0), head=(-4, 8, 6), coffin=(0, 0, -4), **tap(1.45, .30, .84, 1), lp=(1.12, 1.80, 1.30))),
        (.14, dict(hips_pos=(.11, .06, -.25), hips=(4, 3, 5), spine=(2, -4, -2), chest=(3, -6, -4), head=(-4, 9, 4), coffin=(0, 0, -5), **tap(1.40, .22, .92, .4), lp=(1.14, 1.74, 1.24))),
        (.32, dict(hips_pos=(.01, .06, -.10), hips=(2, -3, 0), spine=(1, 0, 0), chest=(0, 0, 0), head=(-6, 6, 0), coffin=(0, 0, 0), **tap(1.30, .0, 1.04, .0), lp=(1.10, 1.95, 1.42))),
        (.50, dict(hips_pos=(-.09, .06, -.20), hips=(3, -6, -4), spine=(2, 4, 2), chest=(2, 6, 4), neck=(-2, -2, 0), head=(-4, -6, -8), coffin=(0, 0, 4), **tap(1.22, -.26, .84, 1), lp=(1.08, 2.02, 1.36))),
        (.64, dict(hips_pos=(-.11, .06, -.25), hips=(4, -3, -5), spine=(2, 4, 2), chest=(3, 6, 4), head=(-4, -8, -6), coffin=(0, 0, 5), **tap(1.26, -.16, .92, .4), lp=(1.06, 2.02, 1.28))),
        (.82, dict(hips_pos=(-.01, .06, -.10), hips=(2, 3, 0), spine=(1, 0, 0), chest=(0, 0, 0), head=(-6, 2, 0), coffin=(0, 0, 0), **tap(1.36, .06, 1.04, .0), lp=(1.10, 1.90, 1.40)))],
        loop=True, base={**STANCE, 'foot_L': (.04, .30, 0, 0, 8), 'foot_R': (.04, .30, 0, 0, 10)}, overlap=.05,
        gait=dict(stride=st, lift=.30, duty=.58, width=1.05, heel=38, toe=10), springs=cloth(calm=.30), events=[thud(0), thud(.02, MAUL), thud(.5), thud(.52, MAUL)])

    # low along the cord: the maul skates ahead on it, the box flat behind his neck
    st = 6.0
    low_ = dict(foot_L=(.02, .15, 0, 0, 6), foot_R=(.02, .15, 0, 0, 6), gp=(.42, 2.30, 1.05), gd=(-.10, 1, -.28), gg=1.0, gr=0, two=1.0, lg=-.70, eR=(.9, -.5, .2), eL=(.9, -.5, .2))
    clip('run', .5, [
        (0, dict(hips_pos=(.05, .10, -.52), hips=(13, 7, 3), spine=(7, -3, -2), chest=(4, -4, -2), neck=(-4, 0, 0), head=(-14, 2, 0), coffin=(2, 0, -3))),
        (.25, dict(hips_pos=(0, .10, -.38), hips=(11, 0, 0), spine=(6, 0, 0), chest=(2, 0, 0), neck=(-4, 0, 0), head=(-12, 0, 0), coffin=(-2, 0, 0))),
        (.50, dict(hips_pos=(-.05, .10, -.52), hips=(13, -7, -3), spine=(7, 3, 2), chest=(4, 4, 2), neck=(-4, 0, 0), head=(-14, -2, 0), coffin=(2, 0, 3))),
        (.75, dict(hips_pos=(0, .10, -.38), hips=(11, 0, 0), spine=(6, 0, 0), chest=(2, 0, 0), neck=(-4, 0, 0), head=(-12, 0, 0), coffin=(-2, 0, 0)))],
        loop=True, base={**STANCE, **low_}, overlap=.02, gait=dict(stride=st, lift=.42, duty=.30, width=.95, heel=48, toe=8), springs=cloth(calm=1.1), events=[thud(0), thud(.5)])

    # the long maul: back over the box until the whole man is a bow, then five metres of iron out of his right shoulder and across
    T = .95 + .12 + .73
    lift = dict(hips_pos=(.06, -.05, -.18), hips=(2, -8, 0), spine=(1, -8, 0), chest=(0, -10, 0), neck=(0, 6, 0), head=(-6, 16, 4), gp=(1.85, .50, 1.55), gd=(.55, .75, .30), gg=0, gr=20, lp=(1.05, 2.05, 1.35))
    wound = dict(hips_pos=(.12, -.32, -.12), hips=(-9, -18, 3), spine=(-7, -14, 2), chest=(-9, -16, 5), neck=(2, 14, 0), head=(-6, 34, 6), foot_L=(.10, .62, 0, 0, 0), foot_R=(.08, -.62, 0, 0, 30),
                 gp=(1.95, -.25, 3.95), gd=(.05, -.80, .55), gg=0, gr=0, eR=(.9, -.2, .6), lp=(.75, 2.35, 2.10), ld=(-.1, .95, .15))
    coil = {**wound, 'hips_pos': (.14, -.42, -.22), 'hips': (-11, -21, 4), 'chest': (-12, -19, 6), 'gp': (1.80, -.45, 4.10), 'gd': (-.05, -.93, .28)}
    over = dict(hips_pos=(.05, .10, -.30), hips=(3, -6, 0), spine=(3, -4, 0), chest=(2, -6, 0), neck=(0, 6, 0), head=(-10, 16, 0), foot_L=(.10, 1.00, 0, 0, 0), foot_R=(.08, -.62, 0, -14, 30), gp=(1.55, 2.05, 3.85), gd=(.12, .55, .83), gg=0, gr=0, eR=(.9, -.3, .3), lp=(1.25, 1.30, 1.70))
    hit = dict(hips_pos=(0, .52, -.62), hips=(15, 6, 0), spine=(10, 7, 0), chest=(8, 9, -2), neck=(-4, 0, 0), head=(-16, -4, 0), foot_L=(.10, 1.05, 0, 0, 0), foot_R=(.08, -.62, 0, -34, 30), gp=(.62, 3.05, 1.12), gd=(.0, 1, -.3), gg=1, gr=0, lp=(1.45, .60, 1.55), ld=(.5, -.4, -.6))
    skid = {**hit, 'hips': (15, 14, -1), 'spine': (10, 13, -1), 'chest': (8, 17, -4), 'head': (-16, -18, 0), 'gp': (-.30, 2.95, 1.05), 'gd': (-.62, .78, -.28), 'gr': 30}
    far = {**hit, 'hips_pos': (-.05, .48, -.58), 'hips': (13, 18, -2), 'spine': (9, 17, -2), 'chest': (7, 22, -5), 'head': (-14, -26, 2), 'gp': (-.75, 2.55, 1.02), 'gd': (-.93, .40, -.28), 'gr': 40}
    heave = dict(hips_pos=(0, .20, -.30), hips=(6, 6, 0), spine=(5, 6, 0), chest=(4, 7, 0), head=(-8, -4, 6), foot_L=(.08, .80, 0, 0, 6), foot_R=(.04, -.40, 0, 0, 20), gp=(.95, 2.00, 1.05), gd=(-.30, .95, -.2), gg=1, gr=60, lp=(1.25, 1.50, 1.35))
    clip('attack1', T, [(0, {}), (.10, lift, 'inout'), (.29, wound, 'inout'), (.42, coil, 'inout'), (.485, over, 'in'), (.528, hit, 'linear'), (.594, skid, 'out'), (.66, far, 'out'), (.74, {**far, 'hips_pos': (-.05, .46, -.64)}, 'inout'), (.88, heave, 'inout'), (1, {}, 'inout')],
         overlap=.012, events=attack(.95, .12, .73, cue(.02, 'wright.windup'), cue(.47, 'boss.sweep', MAUL), thud(.49), boom(.528, 'slamcrack', MAUL)))

    # a nail out of the sheaf, up into the dark, and the ear turned after it
    T = .35 + .05 + 1.1
    feel = dict(hips_pos=(.0, -.05, -.10), hips=(-3, 4, 0), spine=(-2, 4, 0), chest=(-3, 6, 2), head=(-8, -10, 14), pick=1.0, ld=(-.25, -.10, .95), ln=(-.6, -.3, 0), eL=(.95, .2, .1), fingers_L=(66, 0, 0))
    pluck = {**feel, 'pick': 0.0, 'chest': (-6, 8, 3), 'lp': (1.30, .80, 4.45), 'ld': (.2, -.1, 1), 'ln': (-.6, .4, 0)}
    fling = dict(hips_pos=(0, .02, .10), hips=(-9, 2, 0), spine=(-8, 2, 0), chest=(-10, 4, 2), neck=(-6, 0, 0), head=(-16, 6, 6), lp=(1.60, 1.75, 4.95), ld=(.35, .35, 1), ln=(-.2, 1, -.2), eL=(.95, .1, .1), fingers_L=(-12, 0, 0), foot_L=(.06, .34, 0, -10, 10))
    after = {**fling, 'hips_pos': (0, .03, .02), 'lp': (1.75, 2.05, 4.20), 'ld': (.35, .8, .5), 'head': (-20, 14, -10)}
    hark = dict(hips_pos=(.02, -.02, -.08), hips=(-3, 0, 0), spine=(-3, 0, 0), chest=(-4, 4, 0), neck=(-6, 8, 0), head=(-16, 22, -22), lp=(1.30, 1.95, 2.75), ld=(.2, .8, .5), ln=(-.3, .5, -.8), eL=(.95, .1, .1))
    clip('attack2', T, [(0, {}), (.12, feel, 'out'), (.175, pluck, 'inout'), (.233, fling, 'in'), (.30, after, 'out'), (.46, hark, 'inout'), (.70, {**hark, 'lp': (1.28, 2.0, 2.35), 'head': (-12, 18, -20)}, 'inout'), (1, {}, 'inout')],
         overlap=0, post=thrown(.12, .233, .97), events=attack(.35, .05, 1.1, cue(.02, 'wright.windup'), cue(.20, 'enemy.hauler.sweep', HANDL), cancel=.55))

    # the lid falls: up on his toes with the box over his head, a breath, then he and his house come down
    T = 1.15 + .10 + 1.8
    squat = dict(hips_pos=(0, .05, -.55), hips=(10, 0, 0), spine=(8, 0, 0), chest=(6, 0, 0), head=(-6, 0, 0), foot_L=(.08, .30, 0, 0, 10), foot_R=(.08, -.20, 0, 0, 16), gp=(1.35, 1.35, .85), lp=(.80, 1.60, 2.70), ld=(-.1, .5, .85), ln=(-.9, -.2, .2), box=(.10, 0, 0))
    rear = dict(hips_pos=(0, -.20, .22), hips=(-34, 0, 0), spine=(-15, 0, 0), chest=(-14, 0, 0), neck=(16, 0, 0), head=(14, 0, 0), look=.4, foot_L=(.08, .30, 0, -18, 10), foot_R=(.08, -.20, 0, -18, 16), box=(1.15, .02, 0), coffin=(4, 0, 0),
                gp=(1.45, .50, 4.75), gd=(.38, -.10, -.92), gg=0, gr=0, lp=(.95, .30, 4.80), ld=(-.1, .1, 1), ln=(-1, -.2, 0), eL=(1, .1, .0), eR=(1, .1, .0))
    hang = {**rear, 'hips_pos': (0, -.10, .30), 'hips': (-31, 0, 0), 'box': (1.32, .02, 0), 'coffin': (9, 0, 0), 'foot_L': (.08, .30, 0, -26, 10), 'foot_R': (.08, -.20, 0, -26, 16), 'gp': (1.42, .75, 4.90), 'gd': (.45, -.35, -.82), 'lp': (.95, .60, 4.95)}
    topple = dict(hips_pos=(0, .55, -.35), hips=(-6, 0, 0), spine=(-4, 0, 0), chest=(-2, 0, 0), neck=(4, 0, 0), head=(-4, 0, 0), foot_L=(.08, .10, 0, -40, 10), foot_R=(.08, -.30, 0, -40, 16), box=(1.30, .05, 0), coffin=(16, 0, 0),
                  gp=(1.25, 2.40, 2.90), gd=(.5, .75, .1), gg=0, gr=0, lp=(1.05, 2.45, 2.95), ld=(0, .9, .3), ln=(-1, 0, 0), eL=(1, .1, .0), eR=(1, .1, .0))
    flat = dict(hips_pos=(0, .55, -1.60), hips=(25, 0, 0), spine=(3, 0, 0), chest=(0, 0, 0), neck=(4, 0, 0), head=(4, 14, 6), look=0, foot_L=(.18, -1.55, .02, -66, 6), foot_R=(.20, -1.75, .02, -66, 10), box=(1.05, -.18, 0), coffin=(9, 0, 0),
                gp=(1.45, 1.80, .30), gd=(.55, .85, 0), gg=1, gr=85, lp=(1.45, 2.05, .14), ld=(.35, .9, -.05), ln=(0, 0, -1), eL=(1, .1, .3), eR=(1, .1, .3))
    jolt = {**flat, 'hips_pos': (0, .55, -1.55), 'coffin': (5, 0, 2), 'box': (1.10, -.08, 0)}
    grope = {**flat, 'lp': (1.55, 2.25, .14), 'ld': (.6, .8, -.05), 'coffin': (8, 0, -1), 'head': (0, -10, -6)}
    knees = dict(hips_pos=(0, .20, -1.02), hips=(16, 0, 0), spine=(6, 0, 0), chest=(4, 0, 0), neck=(0, 0, 0), head=(-6, 0, 0), look=.6, foot_L=(.12, -.55, .04, -50, 8), foot_R=(.12, -.80, .04, -54, 10), box=(.55, -.06, 0), coffin=(6, 0, 2),
                 gp=(1.35, 1.75, .55), gd=(.35, .95, -.2), gg=1, gr=70, lp=(1.10, 2.05, .16), ld=(.1, 1, -.05), ln=(0, 0, -1), eL=(1, .0, .3), eR=(1, .0, .3))
    rise = dict(hips_pos=(0, .10, -.42), hips=(9, 0, 1), spine=(6, 0, 1), chest=(4, 0, 2), head=(-6, 4, 8), foot_L=(.08, .30, 0, 0, 10), foot_R=(.06, -.40, 0, -20, 14), box=(.18, .03, 0), coffin=(-3, 0, -2), gp=(1.40, 1.35, .80), lp=(.95, 1.45, 2.30), ld=(-.1, .6, .75), ln=(-.9, -.2, .2))
    clip('attack3', T, [(0, {}), (.10, squat, 'inout'), (.235, rear, 'inout'), (.29, hang, 'inout'), (.342, topple, 'in'), (.377, flat, 'linear'), (.40, jolt, 'out'), (.435, flat, 'in'), (.52, grope, 'inout'), (.60, {**flat, 'coffin': (7, 0, 1)}, 'inout'), (.74, knees, 'inout'), (.87, rise, 'inout'), (1, {}, 'inout')],
         overlap=.0, events=attack(1.15, .10, 1.8, cue(.02, 'wright.windup'), cue(.365, 'wright.lid', GROUND), boom(.377, 'coffinlid'), thud(.41), cancel=.9))

    # the cord: hand over hand round the head of the maul, a slow bend backwards until everything shakes, one hard pull
    T = 2.0 + .10 + 1.0
    hold = dict(two=1.0, lg=-.62, gg=0, eR=(1, -.2, .0), eL=(1, -.2, .0))
    crank = dict(hips_pos=(0, .18, -.42), hips=(8, 0, 0), spine=(6, 0, 0), chest=(4, 0, 0), head=(-12, 0, 6), foot_L=(.14, .60, 0, 0, 10), foot_R=(.10, -.30, 0, 0, 20), gp=(.55, 2.15, 1.75), gd=(.42, .86, .10), gr=0, **hold)
    r0 = 1080
    crank2 = {**crank, 'hips': (9, 3, 2), 'chest': (5, 5, 2), 'gp': (.60, 2.05, 1.95), 'gr': r0 * .33, 'reel': (400, 0, 0)}
    crank3 = {**crank, 'hips': (8, -3, -2), 'chest': (4, -5, -2), 'gp': (.48, 2.20, 1.70), 'gr': r0 * .66, 'reel': (800, 0, 0)}
    crank4 = {**crank, 'gp': (.55, 2.10, 1.85), 'gr': r0, 'reel': (1200, 0, 0)}
    lean = dict(hips_pos=(0, -.55, -.62), hips=(-8, 0, 0), spine=(-3, 0, 0), chest=(-2, 0, 0), head=(-6, 0, 4), foot_L=(.16, .85, 0, 0, 10), foot_R=(.14, .10, 0, 0, 22), gp=(.50, 1.75, 1.95), gd=(.30, .92, -.08), gr=r0, reel=(1200, 0, 0), **hold)
    strain = {**lean, 'hips_pos': (0, -.72, -.72), 'hips': (-11, 4, 2), 'chest': (-4, 5, 2), 'gp': (.50, 1.62, 1.90), 'shake': .018}
    yank = dict(hips_pos=(.05, -.95, -.40), hips=(-22, -12, 0), spine=(-10, -12, 0), chest=(-10, -16, 0), neck=(0, 8, 0), head=(-4, 22, 0), foot_L=(.16, .85, 0, 14, 10), foot_R=(.14, -.35, 0, 0, 26), gp=(1.60, .62, 2.70), gd=(.62, -.05, .78), gr=r0, reel=(1330, 0, 0), **hold)
    reel_ = {**yank, 'hips_pos': (.05, -1.05, -.55), 'hips': (-19, -15, 0), 'gp': (1.62, .40, 2.80), 'gd': (.62, -.42, .66)}
    settle = dict(hips_pos=(.0, -.20, -.28), hips=(-3, -4, 1), spine=(0, -3, 1), chest=(0, -2, 1), head=(-6, 8, 8), foot_L=(.10, .60, 0, 0, 10), foot_R=(.04, -.30, 0, 0, 18), gp=(1.35, 1.10, 1.15), gd=(.15, .97, -.05), gg=.0, gr=r0 + 60, reel=(1440, 0, 0), two=0.0, lp=(1.05, 1.85, 1.55))
    clip('special1', T, [(0, {}), (.055, {**crank, 'two': .9, 'gr': 20}, 'inout'), (.115, crank2, 'linear'), (.175, crank3, 'linear'), (.25, crank4, 'out'), (.36, lean, 'inout'), (.50, strain, 'inout'), (.60, {**strain, 'hips_pos': (0, -.78, -.80), 'shake': .03}, 'inout'),
                         (.645, yank, 'in'), (.70, reel_, 'out'), (.80, {**reel_, 'hips_pos': (.04, -.80, -.48)}, 'inout'), (.90, settle, 'inout'), (1, dict(gr=r0 + 62, reel=(1440, 0, 0)), 'inout')],
         overlap=.0, events=attack(2.0, .10, 1.0, cue(.02, 'wright.reel', MAUL), cue(.64, 'wright.pull', MAUL), boom(.645, 'cordpull'), cancel=.86))

    # the hot seal: a deep bow, the head end of the box goes down over his neck and the wax runs out of it
    T = 1.1 + .10 + .80
    under = dict(hips_pos=(0, -.10, -.35), hips=(-6, 0, 0), spine=(-3, 0, 0), chest=(-4, 0, 0), head=(-6, 0, 0), foot_L=(.12, .45, 0, 0, 10), foot_R=(.10, -.30, 0, 0, 18), gp=(1.45, 1.10, .82), lp=(.92, 1.30, 3.05), ld=(-.1, .5, .85), ln=(-.95, -.2, .1), eL=(1, .1, .0))
    bow = dict(hips_pos=(0, .15, .02), hips=(30, 0, 0), spine=(12, 0, 0), chest=(10, 0, 0), neck=(6, 0, 0), head=(2, 0, 0), look=.5, foot_L=(.14, .50, 0, 0, 10), foot_R=(.12, -.35, 0, -6, 18), gp=(1.50, 2.00, .85), gd=(.25, .95, -.2), lp=(1.00, 2.30, 1.75), ld=(-.1, .75, .55), ln=(-.95, -.2, .1), eL=(1, .1, .3),
               box=(.25, .05, 0), coffin=(9, 0, 0), lid_L=(7, 0, 0), lid_R=(9, 0, 0))
    tip_ = {**bow, 'hips': (33, 2, 0), 'coffin': (13, 0, 7), 'lid_L': (5, 0, 0), 'lid_R': (13, 0, 0)}
    pour = {**bow, 'hips_pos': (0, .24, -.16), 'hips': (38, 0, 0), 'chest': (14, 0, 0), 'coffin': (18, 0, 0), 'lid_L': (30, 0, 0), 'lid_R': (40, 0, 0)}
    clip('special2', T, [(0, {}), (.14, under, 'inout'), (.36, bow, 'inout'), (.46, tip_, 'inout'), (.52, {**bow, 'coffin': (11, 0, -5)}, 'inout'), (.55, pour, 'in'), (.62, {**pour, 'coffin': (14, 0, 4), 'lid_L': (14, 0, 0), 'lid_R': (22, 0, 0)}, 'out'), (.74, {**bow, 'lid_L': (2, 0, 0), 'lid_R': (3, 0, 0)}, 'inout'), (1, {}, 'inout')],
         overlap=.015, events=attack(1.1, .10, .80, cue(.02, 'wright.windup'), cue(.50, 'wright.wax', LID), boom(.55, 'waxsplash', HEAD)))

    # walking the cord: he lays the maul on it, sinks behind it like a runner, and is gone when the clip strikes
    T = 1.1 + .10 + .60
    lay = dict(hips_pos=(0, -.15, -.50), hips=(9, 0, 0), spine=(5, 0, 0), chest=(4, 0, 0), head=(-10, 0, 6), foot_L=(.08, .55, 0, 0, 6), foot_R=(.06, -.55, 0, -14, 14), gp=(.60, 2.15, 1.00), gd=(-.08, 1, -.28), gg=1, gr=0, two=1.0, lg=-.70, eR=(.9, -.5, .2), eL=(.9, -.5, .2))
    crouch = {**lay, 'hips_pos': (0, -.70, -.95), 'hips': (14, 0, 0), 'spine': (8, 0, 0), 'chest': (6, 0, 0), 'head': (-16, 0, 0), 'foot_L': (.08, .40, 0, -8, 6), 'foot_R': (.06, -.95, 0, -34, 14), 'gp': (.50, 1.80, .92)}
    tense = {**crouch, 'hips_pos': (0, -.85, -1.02), 'gp': (.50, 1.70, .90), 'shake': .012}
    off = {**lay, 'hips_pos': (0, .45, -.48), 'hips': (15, 0, 0), 'spine': (8, 0, 0), 'chest': (4, 0, 0), 'head': (-14, 0, 0), 'foot_L': (.04, .90, .10, 8, 6), 'foot_R': (.04, -1.15, .10, -56, 8), 'gp': (.42, 2.60, 1.02)}
    clip('special3', T, [(0, {}), (.16, lay, 'inout'), (.38, crouch, 'inout'), (.52, tense, 'inout'), (.57, {**tense, 'hips_pos': (0, -.92, -1.05)}, 'inout'), (.611, off, 'in'), (.67, {**off, 'hips_pos': (0, .55, -.55)}, 'out'), (.82, {**lay, 'hips_pos': (0, .10, -.40)}, 'inout'), (1, {}, 'inout')],
         overlap=.0, events=attack(1.1, .10, .60, cue(.02, 'wright.reel', MAUL), cue(.60, 'wright.run'), thud(.611)))

    # change of phase: a knock from inside, he claws over his shoulder at the lid, the boards split and the light stands over him; then he forces it shut.
    # Bent forward at the high point, so that every side of the camera looks into the box
    T = 2.4
    knock = dict(hips_pos=(0, .04, -.34), hips=(8, 0, 2), spine=(5, 0, 2), chest=(5, 0, 2), neck=(-6, 0, 0), head=(-12, 0, 12), foot_L=(.10, .40, 0, 0, 12), foot_R=(.08, -.30, 0, 0, 20), lid_L=(26, 0, 0), lid_R=(19, 0, 0))
    claw = dict(hips_pos=(0, -.10, -.35), hips=(-4, 6, 0), spine=(-3, 6, 0), chest=(-4, 10, 4), neck=(4, -6, 0), head=(4, -14, 16), foot_L=(.12, .45, 0, 0, 12), foot_R=(.10, -.35, 0, 0, 20), lp=(.62, .55, 3.95), ld=(-.35, -.85, .25), ln=(-.2, -.2, -1), eL=(1, .5, .4), gp=(1.45, 1.25, .84))
    tear = {**claw, 'hips_pos': (0, -.22, -.12), 'hips': (-14, 4, 0), 'spine': (-9, 4, 0), 'chest': (-10, 6, 2), 'lp': (.95, .25, 4.55), 'lid_L': (14, 0, 0), 'shake': .02}
    burst = dict(hips_pos=(0, .16, -.34), hips=(9, 0, 0), spine=(5, 0, 0), chest=(2, 0, 0), neck=(-14, 0, 0), head=(-24, 0, 0), foot_L=(.18, .55, 0, 0, 14), foot_R=(.16, -.45, 0, 0, 24), lid_L=(124, 0, 0), lid_R=(108, 0, 0), coffin=(-4, 0, 0),
                 lp=(2.45, 1.35, 2.75), ld=(.85, .25, .30), ln=(-.1, 1, .1), eL=(.4, -.8, .2), gp=(2.10, 1.15, 2.55), gd=(.80, .35, .42), gg=0, gr=0, eR=(.4, -.8, .2))
    howl = {**burst, 'hips_pos': (.03, .20, -.42), 'chest': (0, 6, 4), 'head': (-28, 10, 10), 'lid_L': (112, 0, 0), 'lid_R': (118, 0, 0), 'shake': .035}
    howl2 = {**burst, 'hips_pos': (-.03, .20, -.40), 'chest': (1, -6, -4), 'head': (-27, -12, -10), 'lid_L': (122, 0, 0), 'lid_R': (106, 0, 0), 'shake': .035}
    shut = dict(hips_pos=(0, .12, -.58), hips=(14, 0, 0), spine=(10, 0, 0), chest=(9, 0, 0), head=(-4, 4, 6), foot_L=(.14, .50, 0, 0, 12), foot_R=(.12, -.40, 0, 0, 20), lid_L=(0, 0, 0), lid_R=(0, 0, 0), gp=(1.55, 1.65, .85), gd=(.05, .97, -.2), lp=(1.35, 1.85, 1.05))
    clip('roar', T, [(0, {}), (.035, knock, 'out3'), (.09, {**knock, 'hips_pos': (0, .02, -.22), 'lid_L': (0, 0, 0), 'lid_R': (0, 0, 0)}, 'in'), (.18, claw, 'inout'), (.27, tear, 'inout'), (.36, {**tear, 'hips': (-16, 5, 0), 'lid_L': (20, 0, 0), 'lp': (.98, .20, 4.62), 'shake': .035}, 'inout'),
                     (.40, burst, 'in'), (.50, howl, 'out'), (.60, howl2, 'inout'), (.70, {**howl, 'lid_L': (88, 0, 0), 'lid_R': (80, 0, 0)}, 'inout'), (.80, shut, 'in'), (.86, {**shut, 'lid_R': (5, 0, 0), 'lid_L': (3, 0, 0)}, 'out'), (.90, shut, 'in'), (1, {}, 'inout')],
         overlap=.012, noise=.6, events=[cue(.02, 'wright.lid', LID), cue(.38, 'boss.roar', HEAD), cue(.39, 'wright.wax', LID), boom(.40, 'coffinlid', LID), thud(.80), thud(.82, MAUL)])

    # the opening: down on his knees, the lid thrown back like the wings of a beetle, all his candles burning
    clip('stun', 1.4, [(0, dict(hips_pos=(.04, .10, -1.00), chest=(6, 0, 3), head=(14, 6, 12), lid_L=(146, 0, 0), lid_R=(132, 0, 0))),
                       (.40, dict(hips_pos=(-.02, .06, -.93), spine=(1, 0, 0), chest=(-3, 0, 0), neck=(2, 0, 0), head=(2, 0, 4), lid_L=(140, 0, 0), lid_R=(137, 0, 0))),
                       (.62, dict(hips_pos=(-.04, .07, -.95), spine=(2, 0, -1), chest=(-1, 0, -3), neck=(4, 0, 0), head=(6, -8, -6), lid_L=(144, 0, 0), lid_R=(133, 0, 0)))],
         loop=True, base={**STANCE, **KNEEL}, overlap=.06, noise=.4)

    # the end: he takes the box off, sets it down, lies down in it and closes the lid
    T = 4.0
    away = dict(look=.3)
    reel1 = dict(hips_pos=(0, -.25, -.10), hips=(-10, 0, 2), spine=(-8, 0, 2), chest=(-10, -4, 4), neck=(-6, 0, 0), head=(-14, -6, -8), foot_L=(.12, .40, 0, 0, 12), foot_R=(.12, -.45, 0, 0, 20), lid_L=(24, 0, 0), lid_R=(30, 0, 0), lp=(1.5, 1.0, 3.0), ld=(.6, .3, .7), gp=(1.6, 1.3, 1.3), gg=0)
    BOX = (0, -.95, .02, 0, 180, 0)                                        # turned about: its head end lies away from the one who killed him
    stand = {**away, **dict(hips_pos=(-.05, 1.10, .12), hips=(-26, 14, 3), spine=(-12, 10, 2), chest=(-10, 10, 2), neck=(8, 0, 0), head=(10, 12, 6), foot_L=(.10, 1.35, 0, 0, 10), foot_R=(.10, 1.00, 0, 0, 16), gp=(1.30, 1.45, 1.55), gd=(.25, .55, -.80), gg=1, gr=60)}
    swing = {**stand, 'hips_pos': (-.10, .70, -.10), 'hips': (-16, 24, 5), 'bw': 1.0, 'bp': (1.75, .75, 1.55, 14, 82, 8), 'lp': (1.35, .85, 2.05), 'ld': (.5, .5, -.4), 'eL': (1, .3, .2)}
    down_ = {**stand, 'bw': 1.0, 'bp': BOX, 'lid_L': (0, 0, 0), 'lid_R': (0, 0, 0), 'lp': (.85, .55, 1.60), 'ld': (.2, -.5, -.8), 'eL': (1, .3, .2)}
    opened = {**down_, 'hips_pos': (.0, 1.00, .10), 'hips': (-30, -4, 0), 'chest': (-12, -6, 0), 'lid_L': (132, 0, 0), 'lid_R': (120, 0, 0), 'lp': (.95, .85, 2.15), 'ld': (.2, .3, -.9)}
    inbox = dict(look=0, bw=1.0, bp=BOX, lid_L=(132, 0, 0), lid_R=(120, 0, 0), gp=(1.55, 1.35, .30), gd=(.35, .92, -.2), gg=1, gr=80, eR=(1, 0, .3))
    sit = dict(hips_pos=(0, .50, -1.45), hips=(-62, 0, 0), spine=(-14, 0, 0), chest=(-6, 0, 0), neck=(14, 0, 0), head=(18, 0, 4), foot_L=(.02, 1.75, 0, 4, 6), foot_R=(.02, 1.55, 0, 4, 8), lp=(.95, .35, .95), ld=(.2, .3, -.9), ln=(-.2, -.9, -.2), **inbox)
    # on his back, the shoulders drawn in: the box was never made for him
    narrow = dict(clavicle_L=(0, -34, -10), clavicle_R=(0, 34, 10))
    back = dict(hips_pos=(0, .42, -1.56), hips=(-122, 0, 0), spine=(-14, 0, 0), chest=(-8, 0, 0), neck=(4, 0, 0), head=(30, 0, 6), foot_L=(-.12, 1.02, -.10, 4, 0), foot_R=(-.12, .92, -.10, 4, 0), lp=(.95, -1.10, 1.30), ld=(.5, .1, .85), ln=(-1, 0, 0), eL=(.7, .6, .1), **narrow, **{**inbox, 'gp': (1.35, .20, .16), 'gd': (.8, .6, -.05)})
    # the legs fold away under the boards: nobody sees below the floor
    lie = {**back, 'hips_pos': (0, .40, -1.74), 'hips': (-130, 0, 0), 'spine': (-12, 0, 0), 'chest': (-6, 0, 0), 'foot_L': (-.16, .50, -1.10, -40, 0), 'foot_R': (-.16, .45, -1.10, -40, 0), 'head': (26, 0, 4), 'lp': (1.05, -1.10, 1.32), 'ld': (.4, .0, .9)}
    pull_ = {**lie, 'lid_R': (46, 0, 0), 'lid_L': (86, 0, 0), 'lp': (.62, -1.10, .98), 'ld': (-.4, 0, .9)}
    closed = {**lie, 'lid_L': (0, 0, 0), 'lid_R': (0, 0, 0), 'lp': (.10, -1.05, .30), 'ld': (-.6, -.3, .1), 'ln': (0, 0, -1)}
    s = lambda x: x / T
    clip('death', T, [(0, {}), (s(.25), reel1, 'out3'), (s(.50), {**reel1, 'hips_pos': (0, -.15, -.25), 'chest': (-2, 0, 0), 'head': (4, 4, 6), 'lid_L': (6, 0, 0), 'lid_R': (9, 0, 0)}, 'inout'), (s(.90), swing, 'inout'), (s(1.2), down_, 'in'),
                      (s(1.5), opened, 'inout'), (s(1.75), {**opened, 'hips': (-28, 0, 0), 'head': (18, 0, 0)}, 'inout'), (s(2.15), sit, 'inout'), (s(2.45), back, 'inout'), (s(2.70), lie, 'inout'), (s(2.92), pull_, 'in'), (s(3.03), {**closed, 'lid_L': (40, 0, 0), 'lp': (.50, -1.10, .70)}, 'linear'), (s(3.1), closed, 'in'), (1, closed)],
         overlap=.0, post=laid(.60, .775), springs=cloth(all=dict(floor=-99), apron=dict(gravity=.7, floor=-99)), events=[cue(.01, 'wright.bound'), cue(s(1.2), 'wright.lid', GROUND), thud(s(1.2)), thud(s(2.15)), cue(s(3.1), 'wright.lid', LID), boom(s(3.1), 'coffinlid'), thud(s(3.1))])

    # a coffin stands up out of the floor; the game lifts him by 5.9 (1 - t)^2 while this plays. What looked like its shadow unfolds
    fold = dict(look=0, hips_pos=(0, -.30, -1.15), hips=(-46, 0, 0), spine=(-10, 0, 0), chest=(-10, 0, 0), neck=(34, 0, 0), head=(40, 0, 0), foot_L=(-.05, .55, 0, 0, 4), foot_R=(-.05, .45, 0, 0, 6), box=(.95, .0, 0), coffin=(-3, 0, 0),
                gp=(.62, 1.00, 1.05), gd=(.05, .10, 1), gg=0, gr=0, eR=(1, .1, .1), lp=(.50, 1.05, 1.05), ld=(-.5, .4, -.7), ln=(-.4, -.9, 0), eL=(1, .1, .1))
    stir = {**fold, 'coffin': (-3, 0, 4), 'neck': (28, 0, 0)}
    half_ = dict(look=.5, hips_pos=(0, -.12, -.70), hips=(-26, 0, 2), spine=(-6, 0, 0), chest=(-6, 0, 0), neck=(12, 0, 0), head=(14, 0, 6), foot_L=(.02, .42, 0, 0, 8), foot_R=(.0, -.05, 0, 0, 12), box=(.45, .04, 0), coffin=(-6, 0, -2),
                 gp=(1.30, 1.25, 1.35), gd=(.35, .60, .70), gg=0, gr=20, eR=(1, .1, .1), lp=(1.45, 1.35, 1.75), ld=(.6, .6, .1), ln=(0, -.4, -1))
    drop = dict(hips_pos=(0, .10, -.36), hips=(6, 0, 1), spine=(5, 0, 1), chest=(5, 0, 1), neck=(4, 0, 0), head=(4, 4, 10), foot_L=(.06, .34, 0, 0, 10), foot_R=(.0, -.22, 0, 0, 16), box=(.0, .0, 0), coffin=(4, 0, 0), gp=(1.46, 1.35, .80), gd=(.10, .98, -.2), gg=1, lp=(1.20, 1.90, 1.10))
    clip('spawn', 1.98, [(0, fold), (.30, stir, 'inout'), (.42, {**fold, 'coffin': (-4, 0, -4)}, 'inout'), (.52, {**fold, 'neck': (24, 0, 0)}, 'inout'), (.68, half_, 'inout'), (.80, drop, 'in'), (.88, {**drop, 'hips_pos': (0, .06, -.22), 'coffin': (-1, 0, 0)}, 'out'), (1, {}, 'inout')],
         overlap=.01, noise=.4, springs={k: {**v, 'floor': -99, 'inertia': v['inertia'] * .3} for k, v in CLOTH.items()},
         events=[cue(.0, 'wright.reel', GROUND), boom(.08, 'gravespawn', GROUND), thud(.80), cue(.80, 'wright.lid', LID)])
    return out


def laid(drop, shut):
    """The maul stays where the hand lets go of it. When the lid shuts, nothing may look out of the box: whoever lies in it sinks through its floor."""
    def post(Rg, clip, frames):
        N = len(frames) - 1
        a = round(drop * N)
        lay = frames[a]['maul'].copy()
        for f, P in enumerate(frames):
            if f > a:
                M = lay.copy()
                M.translation.z -= .10 * float(sm(0, 5, f - a))
                P['maul'] = M
            k = .40 * float(sm(shut - .10, shut - .035, f / N)) + .60 * float(sm(shut - .040, shut, f / N))
            if k > 0:
                box = {b: P[b].copy() for b in kids(Rg, 'coffin') + ['maul']}
                M = P['hips'].copy()
                M.translation.z -= 1.3 * k
                move(Rg, P, 'hips', M)
                P.update(box)
    return post


# --- write, check, export --------------------------------------------------------------------------------------------
FREE = ('coffin', 'maul', 'nail')                                      # bones that leave their joints


def write(arm, clip, frames):
    """A.write that also keeps the places of the bones that leave their joints."""
    Rg = A.Rig(arm)
    A.write(arm, clip, frames)
    act = bpy.data.actions[clip.name]
    bag = act.layers[0].strips[0].channelbag(act.slots[0])
    n = len(frames)
    t = np.arange(n, dtype=np.float32)
    for b in FREE:
        p = Rg.t[b]['parent']
        K = Rg.rest[b].inverted() @ Rg.rest[p]
        L = np.array([(K @ P[p].inverted() @ P[b]).translation for P in frames])
        if np.abs(L).max() < 3e-4:
            continue
        for i in range(3):
            fc = bag.fcurves.new(f'pose.bones["{b}"].location', index=i)
            fc.keyframe_points.add(n)
            fc.keyframe_points.foreach_set('co', np.column_stack([t, L[:, i]]).astype(np.float32).ravel())
            fc.keyframe_points.foreach_set('interpolation', np.full(n, 1, np.int32))
            fc.update()


def report(sk, c, fr):
    q = [sk.verts(P) for P in fr]
    keep = sk.part != sk.names.index('nail')
    z = np.array([v[keep, 2].min() for v in q])
    k = int(z.argmin())
    body = np.isin(sk.part, [i for i, n in enumerate(sk.names) if n not in ('nail', 'sheafA', 'sheafB', 'sheafC')])
    line = f'{c.name}: lowest {z.min():.2f} ({sk.names[sk.part[keep][int(q[k][keep, 2].argmin())]]} at {k / (len(fr) - 1):.2f}), top {max(v[keep, 2].max() for v in q):.2f} without nails {max(v[body, 2].max() for v in q):.2f}, arms short by L {c.short["_L"]:.2f} R {c.short["_R"]:.2f}'
    hit = [e['t'] for e in c.events if e['type'] == 'hit_start']
    if hit:
        v = q[round(hit[0] * (len(fr) - 1))]
        h = v[sk.part == sk.names.index('maul')].mean(0)
        line += f' | at the strike: maul side {-h[0]:.2f} forward {-h[1]:.2f} up {h[2]:.2f}, box forward {-v[sk.part == sk.names.index("box"), 1].min():.2f}, top {v[body, 2].max():.2f}'
    if c.name == 'stun':
        line += ' | lids above the rim of the box ' + str([round(float(q[0][sk.part == sk.names.index('lid' + s), 2].max() - q[0][sk.part == sk.names.index('box'), 2].max()), 2) for s in 'LR'])
    if c.name == 'death':
        v = q[-1]
        b = sk.part == sk.names.index('box')
        line += f' | box lies z {v[b, 2].min():.2f} .. {v[b, 2].max():.2f}, forward {-v[b, 1].max():.2f} .. {-v[b, 1].min():.2f}'
        inside = ('trunk', 'head', 'mask', 'armL', 'armR', 'handL', 'handR', 'legL', 'legR', 'skirt', 'sleeveL', 'sleeveR', 'cowl', 'harness', 'belt', 'reel', 'haft', 'maul')
        line += ' | above the closed lid: ' + str({n: round(float(v[sk.part == sk.names.index(n), 2].max()), 2) for n in inside})
    if c.gait:
        sp = c.stride / c.duration
        for n in ('legL', 'legR'):
            i = np.nonzero((sk.part == sk.names.index(n)) & (sk.p[:, 2] < .05))[0]
            a = np.array([x[i] for x in q])
            on = (a[1:, :, 2] < .035) & (a[:-1, :, 2] < .035)
            slip = np.linalg.norm((np.diff(a, axis=0) * 30 - (0, sp, 0))[..., :2], axis=2)
            line += f' | {n} down {int(on.any(1).sum())}/{len(q) - 1}, slip {slip[on].mean() if on.any() else 9:.2f} of {sp:.2f} m/s'
    mg.log(line)


def rig(mod):
    global C
    C = mod
    lo = bpy.data.objects[C.ID]
    B._principled(lo.data.materials[0]).inputs['Emission Strength'].default_value = C.EMIT
    u = co(lo).copy()
    set_co(lo, u * C.UNIT)
    t = C.bones()
    for d in t.values():
        d['head'], d['tail'] = tuple(np.array(d['head']) * C.UNIT), tuple(np.array(d['tail']) * C.UNIT)
    arm = R.build(t)
    names, part = [m['name'] for m in __import__('json').loads(lo['mg_parts'])], get_attr(lo, 'mg_part')
    R.bind(lo, arm)
    ride(lo, part, names, u, ['harness'], 'trunk')
    # sockets: middle of the head of the maul, the left palm, the middle of the lid, the mask
    v = lambda p: Vector(np.asarray(p, float) * C.UNIT)
    F = C.maul_frame()
    d, n, th, g = C.palm('L')
    R.socket(arm, 'Socket_RightHand', 'maul', v(C.MAUL_AT), along=(0, -1, 0), edge=(0, 0, -1))
    R.socket(arm, 'Socket_LeftHand', 'hand_L', v(g), along=(0, -1, 0), edge=(0, 0, -1))
    R.socket(arm, 'Socket_Chest', 'coffin', v(C.on_lid(0, .62, .0)))
    R.socket(arm, 'Socket_Head', 'head', v(C.HEAD_AT + (0, -.05, .03)))
    R.socket(arm, 'Socket_Ground', 'root', (0, 0, 0))
    REST.grip, REST.thumb, REST.way, REST.look = {}, {}, {}, {}
    for s in 'LR':
        d, n, th, g = C.palm(s)
        REST.grip['_' + s], REST.thumb['_' + s], REST.way['_' + s], REST.look['_' + s] = v(g), Vector(th), Vector(d), Vector(n)
    REST.maul = Matrix([list(r) for r in F])
    REST.head = (u[part == names.index('maul')] - C.FIST) * C.UNIT
    REST.long = (C.SHAFT - C.GRIP) * C.UNIT
    REST.mid = v(C.cw(0, C.LONG / 2, 0))
    REST.pick = v(C.SHEAF + C.sheaf_dir(C.LOOSE) * .20)
    Rg = A.Rig(arm)
    for s, m in (('L', 1), ('R', -1)):
        a, b = (v(p) for p in C.HINGE[m])
        h = (b - a).normalized() * m
        if h.cross(LEFT * -m).z < 0:                                     # positive = the board swings up and out, never down through the box
            h = -h
        Rg.axes['lid_' + s] = (h, UP, FWD)
        d, n = REST.way['_' + s], REST.look['_' + s]
        Rg.axes['fingers_' + s] = (d.cross(n).normalized(), d, n)
    Rg.axes['reel'] = (LEFT, UP, FWD)
    sk = Skin(arm, lo)
    z = {n: float((u[part == i][:, 2]).min() * C.UNIT) for i, n in enumerate(names)}
    mg.log('rest pose, lowest', {n: round(v, 3) for n, v in sorted(z.items(), key=lambda q: q[1])[:4]})
    want = [a for a in mg.util.args() if a.startswith('only=')]
    cl = [c for c in clips() if not want or c.name in want[0][5:].split(',')]
    for c in cl:
        fr = A.solve(Rg, c)
        report(sk, c, fr)
        write(arm, c, fr)
    A.rest(arm)
    C.OUT.mkdir(parents=True, exist_ok=True)
    glb, js = (C.OUT / f'{C.ID}.glb', C.OUT / 'anim-events.json') if not want else (C.WORK / 'some.glb', C.WORK / 'some.json')
    X.character(arm, lo, glb, cl)
    n = mg.util.tri_count(lo)
    X.events(cl, js, C.ID, float(co(lo)[:, 2].max()), n)
    X.check(glb, cl, height=4.9, max_tris=60000, events_path=js)
    mg.log('bones', len(arm.data.bones), 'triangles', n, 'height', round(float(co(lo)[:, 2].max()), 2), 'width', round(float(np.ptp(co(lo)[:, 0])), 2), 'length', round(float(np.ptp(co(lo)[:, 1])), 2), 'file', round(glb.stat().st_size / 1e6, 2), 'MB')


# --- strips ----------------------------------------------------------------------------------------------------------
PHASES = dict(idle=[0, .22, .40, .72], walk=[i / 8 for i in range(8)], run=[i / 8 for i in range(8)], attack1=[.10, .29, .42, .485, .528, .594, .70, .88], attack2=[.12, .175, .233, .30, .46, .70],
              attack3=[.10, .235, .29, .342, .377, .40, .52, .74, .87], special1=[.055, .115, .25, .50, .60, .645, .70, .90], special2=[.14, .36, .46, .55, .62, .80], special3=[.16, .38, .57, .611, .67, .82],
              roar=[.035, .18, .36, .40, .50, .60, .80, .90], stun=[0, .4, .62], death=[.125, .225, .30, .4375, .5375, .625, .6875, .72, .74, .757, .767, .775], spawn=[0, .20, .35, .52, .60, .68, .80, .90])
STRIKE = [('attack1', .42), ('attack1', .528), ('attack2', .233), ('attack3', .29), ('attack3', .377), ('special1', .60), ('special1', .645), ('special2', .55), ('special3', .57), ('stun', 0.0), ('roar', .45), ('run', .1)]


def poses(mod, cols=6):
    """Strips at the pitch of the game; arguments: clip names or `strike`, yaw=.., cols=.., at=.., sink (spawn as the game lifts it), some (the file of `rig only=..`), px=.., out=.."""
    args = mg.util.args()
    want = [a for a in args if a in PHASES] or list(PHASES)
    opt = dict(a.split('=') for a in args if '=' in a)
    yaw, cols, px = float(opt.get('yaw', 35)), int(opt.get('cols', cols)), int(opt.get('px', 300))
    mod.on_cpu(4) if hasattr(mod, 'on_cpu') else mod.C0.on_cpu(4)
    ms, arm, _ = V._load(mod.WORK / 'some.glb' if 'some' in args else mod.OUT / f'{mod.ID}.glb')
    cells = [(c, f) for c in want for f in PHASES[c]]
    if 'at' in opt:
        cells = [(c, float(f)) for c in want for f in opt['at'].split(',')]
    if 'strike' in args:
        cells = STRIKE
    p, view, w, h = math.radians(V.PITCH), float(opt.get('view', 8.6)), px, px
    rows = []
    for r in range(0, len(cells), cols):
        row = cells[r:r + cols]
        sc = V._scene(f'row{r}', w * cols, h)
        V._rig_lights(sc)
        V._ground(sc)
        for i, (c, f) in enumerate(row):
            for b in arm.pose.bones:
                b.matrix_basis.identity()
            V._pose(arm, c, f)
            x = (i - (cols - 1) / 2) * view * w / h
            s = V._snap(ms)
            if 'sink' in args and c == 'spawn':
                s = [(me, Matrix.Translation((0, 0, -5.9 * (1 - f) ** 2)) @ M) for me, M in s]
            V._put(sc, s, x, yaw)
            V._label(sc, f'{c} {f:g}', Vector((x - view * .46, 0, 1.6)) + Vector((0, math.sin(p), math.cos(p))) * view * .44 + Vector((0, -math.cos(p), math.sin(p))) * 20, view * .05, V.PITCH)
        V._camera(sc, (0, 0, 1.6), ortho=view, dist=24)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), mod.WORK / (opt['out'] + '.png' if 'out' in opt else f'strip_{"_".join(want[:4])}{"" if yaw == 35 else f"_{yaw:g}"}.png'))
