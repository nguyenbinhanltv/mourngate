"""Skeleton, weights and clips of the cantor (cantor.py is the model). Here everything is in metres.

He hangs between two crutches: a pose says where the hammers are, the arms follow. Channel ham_L / ham_R =
(out, forward, up, mouth out, mouth forward, mouth up, flat, ground): place of the hammer bell, where its mouth looks (the claw is behind it), 1 = the shaft stands upright
(0 = it continues the forearm), 1 = the head touches the floor whatever `up` says.
"""
import json
import math
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector
from mathutils.kdtree import KDTree

import mg
from mg import animate as A, bake as B, export as X, preview as V, rig as R, scene as S
from mg.util import co, edges, get_attr, set_co, smoothstep as sm, unit

FWD, UP, LEFT = A.FWD, A.UP, A.LEFT
C = None                                                       # the module cantor.py
SIDES = (('L', 1), ('R', -1))
HP = {}                                                        # points of the hammers in the rest pose, for their contact with the floor
REST = (3.52, .35, .74, 0, 1, 0, 1, 1)
EXTRA = dict(ham_L=REST, ham_R=REST, elb_L=(.733, -.574, .366), elb_R=(.733, -.574, .366), shake=0.0, pipe=0.0, look=1.0)


def G(out, fwd, turn=0.0):
    """Hammer standing on the floor; turn = degrees its mouth looks inwards."""
    a = math.radians(turn)
    return (out, fwd, .5, -math.sin(a), math.cos(a), 0, 1, 1)


def F(out, fwd, up, mouth, flat=0.0, ground=0.0):
    """Hammer in the air."""
    return (out, fwd, up, *unit(np.array(mouth, float)), flat, ground)


class Act(A.Clip):
    """Clip with the channels of EXTRA. crutch = gait of the hammers: dict(stride, duty, lift, L=phase, R=phase)."""

    def __init__(self, *a, post=None, crutch=None, bell=1.0, **k):
        super().__init__(*a, **k)
        full = [(t, {**EXTRA, **p}, e) for t, p, e in self.keys]
        self.x = SimpleNamespace(keys=full, loop=self.loop)
        self.keys = [(t, {b: v for b, v in p.items() if b not in EXTRA}, e) for t, p, e in full]
        self.post, self.crutch, self.swing, self.short = post, crutch, bell, 0.0

    def track(self, name):
        return A._Track(self.x, name, EXTRA[name])


# --- hammers ---------------------------------------------------------------------------------------------------------
def frame(a, b):
    """Rotation with x along a and y as near to b as possible."""
    a = a.normalized()
    b = b - a * b.dot(a)
    b = b.normalized() if b.length > 1e-4 else a.orthogonal().normalized()
    return Matrix((a, b, a.cross(b))).transposed()


def arms(Rg, clip, frames):
    """Carries the hammer heads to their places: shrug, elbow up and out, shaft in line with the forearm or upright."""
    tr = {k: clip.track(k) for k in EXTRA}
    N = len(frames) - 1
    for f, P in enumerate(frames):
        t = f / N
        chest = P['chest'].to_3x3() @ Rg.rest['chest'].to_3x3().inverted()
        for s, m in SIDES:
            v = np.array(tr['ham_' + s](t), float)
            up, fo, ha, cl = ('upperarm_' + s, 'forearm_' + s, 'hand_' + s, 'clavicle_' + s)
            w0, c0 = Rg.head[ha], Vector(C.HAMMER * (m, 1, 1)) * C.UNIT
            s0, f0 = (w0 - c0), FWD
            c = Vector((v[0] * m, -v[1], v[2]))
            mouth = Vector((v[3] * m, -v[4], v[5]))
            flat, gnd = min(max(v[6], 0), 1), min(max(v[7], 0), 1)
            if clip.crutch:
                g = {'heel': 0, 'toe': 0, **clip.crutch}
                gf, gl, _, down = A._gait(Rg, g, '_L', t + g[s])
                c += FWD * gf
                if not down:
                    k = min(1.0, gl / g['lift'] * 1.2)
                    mouth = (mouth + UP * .55 * k * g.get('tip', 1)).normalized()
                    flat *= 1 - .75 * k
                c.z += gl
            else:
                gl = 0
            k = float(tr['shake'](t)[0])
            if k:
                c += Vector((math.sin(f * 2.1 + m), math.sin(f * 2.7 + 2 * m), math.sin(f * 1.9 + 4 * m))) * k
            # the shoulder comes up with the arm
            sh = Rg.carry(P, up).translation
            d = (c - sh)
            lift = float(sm(-1.0, 3.4, d.dot(chest @ UP))) * 24
            reach = float(sm(3.6, 5.6, d.length)) * 10
            ax = chest @ FWD
            q = Quaternion(ax, math.radians(lift) * m) @ Quaternion(chest @ UP, -m * math.radians(reach) * (1 if d.dot(ax) > 0 else -1))
            T = P[cl].translation.copy()
            P[cl] = Matrix.Translation(T) @ (q @ P[cl].to_quaternion()).to_matrix().to_4x4()
            e = tr['elb_' + s](t)
            pole = chest @ Vector((e[0] * m, -e[1], e[2]))
            sh = Rg.carry(P, up).translation
            free = (sh - c).normalized()
            hz = Vector((mouth.x, mouth.y, 0))
            yaw = math.atan2(hz.x, -hz.y) if hz.length > .15 else 0.0
            stand = Quaternion(UP, yaw) @ s0.normalized()
            for _ in range(6):
                shaft = (free * (1 - flat) + stand * flat)
                shaft = shaft.normalized() if shaft.length > .05 else free
                Q = frame(shaft, mouth) @ frame(s0, f0).transposed()
                pts = (HP[s] - np.array(c0)) @ np.array(Q).T
                touch = -float(pts[:, 2].min())                          # height of the head when it lies on the floor in this position
                z = max(touch, c.z * (1 - gnd) + (touch + gl) * gnd)
                at = Vector((c.x, c.y, z))
                wrist = at + Q @ s0
                Rg.two_bone(P, up, fo, wrist, pole)
                got = P[fo] @ (Rg.rest[fo].inverted() @ Rg.tail[fo])
                free = (P[fo].translation - got).normalized()
            clip.short = max(clip.short, (got - wrist).length)
            M = (Q @ Rg.rest[ha].to_3x3()).to_4x4()
            M.translation = got
            P[ha] = M


def stare(Rg, clip, frames):
    """However deep he bends, the face stays turned up to the hero and to the camera (channel look, 0 = the head hangs)."""
    tr, N = clip.track('look'), len(frames) - 1
    for f, P in enumerate(frames):
        w = min(max(float(tr(f / N)[0]), 0), 1)
        M = P['head'].to_3x3() @ Rg.rest['head'].to_3x3().inverted()
        d, side = M @ FWD, M @ LEFT
        up = math.degrees(math.asin(max(-1, min(1, d.z))))
        a = min(max(14 - up, 0), 62)
        a = a * w * (a / (a + 6))
        if a < .1:
            continue
        old = {b: P[b].copy() for b in ('neck', 'head', 'jaw')}
        side = Vector((side.x, side.y, 0)).normalized()
        turn = lambda k: Quaternion(side, -math.radians(a * k)).to_matrix()
        n = old['neck'].translation
        P['neck'] = Matrix.Translation(n) @ (turn(.4) @ old['neck'].to_3x3()).to_4x4()
        h = P['neck'] @ old['neck'].inverted() @ old['head'].translation
        P['head'] = Matrix.Translation(h) @ (turn(1) @ old['head'].to_3x3()).to_4x4()
        P['jaw'] = P['head'] @ old['head'].inverted() @ old['jaw']


def swing(Rg, clip, frames):
    """The bell swings against the body, within the hollow of the chest."""
    N, sub, dt = len(frames) - 1, 4, 1 / 30
    x, v, po, pv = Vector((0, 0, 0)), Vector((0, 0, 0)), None, Vector((0, 0, 0))
    for lap in range(3 if clip.loop else 1):
        for f, P in enumerate(frames):
            if lap and f == 0:
                continue
            o = P['chest'] @ (Rg.rest['chest'].inverted() @ ((Rg.head['bell'] + Rg.tail['bell']) / 2))
            vel = (o - po) / dt if po else Vector((0, 0, 0))
            acc = (vel - pv) / dt if po and (f > 1 or lap) else Vector((0, 0, 0))
            po, pv = o, vel
            for _ in range(sub):
                a = -x * 26 - v * 2.0 - Vector((acc.x, acc.y, 0)) * .42
                v = v + a * dt / sub
                x = x + v * dt / sub
            w = x * clip.swing
            if w.length > .13:                                          # it strikes the ribs
                w = w.normalized() * .13
                x, v = w / max(clip.swing, .01), v * .4
            if lap == (2 if clip.loop else 0):
                P['_bell'] = w.copy()
    if clip.loop:
        frames[0]['_bell'] = frames[-1]['_bell'].copy()
    for P in frames:
        w = P.pop('_bell')
        old = P['bell'].copy()
        q = Quaternion(LEFT, w.y) @ Quaternion(FWD, w.x)
        P['bell'] = Matrix.Translation(old.translation) @ (q @ old.to_quaternion()).to_matrix().to_4x4()
        P['shard'] = P['bell'] @ old.inverted() @ P['shard']


_soft, _walk = A._springs, A._gait


def gait(Rg, g, sfx, t):
    """A._gait with free phases: g['ph'] = {'_L': .., '_R': ..}."""
    return _walk(Rg, g, '_L', t + g['ph'][sfx]) if 'ph' in g else _walk(Rg, g, sfx, t)


def springs(Rg, clip, frames):
    """Replaces A._springs: arms, bell, then all that hangs."""
    if not isinstance(clip, Act):
        return _soft(Rg, clip, frames)
    arms(Rg, clip, frames)
    stare(Rg, clip, frames)
    swing(Rg, clip, frames)
    _soft(Rg, clip, frames)
    k = clip.track('pipe')
    N = len(frames) - 1
    for f, P in enumerate(frames):                                      # the organ breaks from its frame when he falls on it
        a = float(k(f / N)[0])
        if abs(a) > .01:
            for b, tilt, side in (('pipeL_1', 1.0, 14), ('pipeC_1', .9, -5), ('pipeR_1', 1.12, -20)):
                ch = P['chest'].to_3x3() @ Rg.rest['chest'].to_3x3().inverted()
                q = Quaternion(ch @ LEFT, math.radians(a * tilt)) @ Quaternion(ch @ FWD, math.radians(-side * min(1, a / 30)))
                M = Rg.carry(P, b)
                P[b] = Matrix.Translation(M.translation) @ (q @ M.to_quaternion()).to_matrix().to_4x4()
    if clip.post:
        clip.post(Rg, clip, frames)


def pinned(t0, t1, amount=.85):
    """He lies on his back: the wet cope is caught under him instead of being thrown out to the sides."""
    def post(Rg, clip, frames):
        N = len(frames) - 1
        for f, P in enumerate(frames):
            w = amount * float(sm(t0, t1, f / N))
            if w < .01:
                continue
            ch = P['chest'].to_3x3() @ Rg.rest['chest'].to_3x3().inverted()
            for k in 'LCR':
                for i in (1, 2, 3):
                    b = f'cope{k}_{i}'
                    q = P[b].to_quaternion().slerp((ch @ Rg.rest[b].to_3x3()).to_quaternion(), w)
                    o, L = Rg.carry(P, b).translation, (Rg.tail[b] - Rg.head[b]).length
                    d = q @ Vector((0, 1, 0))
                    low = max(-.98, min(.98, (.10 - o.z) / L))            # along the stones, not through them
                    if d.z < low:
                        h = Vector((d.x, d.y, 0)) + (ch @ Vector((0, 0, -1))) * .3
                        h.z = 0
                        q = d.rotation_difference(h.normalized() * math.sqrt(1 - low * low) + Vector((0, 0, low))) @ q
                    P[b] = Matrix.Translation(o) @ q.to_matrix().to_4x4()
    return post


def both_of(*fs):
    def post(*a):
        for f in fs:
            f(*a)
    return post


def fallen_bell(t0, t1, at=(2.20, 1.95), mouth=(.42, .90), spin=150):
    """From t0 the bell no longer hangs on him: it strikes the floor at t1, tips over, rolls to `at` (his left; the reward chest comes to stand 5 m from the corpse on the
    side of the hero, so nothing may lie further out in front) and rests there on lip and shoulder."""
    def post(Rg, clip, frames):
        N, dt = len(frames) - 1, clip.duration / (len(frames) - 1)
        f0, f1 = round(t0 * N), round(t1 * N)
        rest = Rg.rest['bell']
        old = [P['bell'].copy() for P in frames]
        head = Rg.head['bell']
        d0, up0 = Vector(C.BM - C.BT).normalized(), Vector(-C.BY).normalized()                  # crown to mouth, the side with the crack
        slope = math.radians(17)
        d1 = Vector((mouth[0], -mouth[1], 0)).normalized() * math.cos(slope) + UP * math.sin(slope)
        side = d1.cross(UP).normalized()
        u1 = Quaternion(d1, math.radians(-24)) @ side.cross(d1).normalized()                    # the crack looks up, a little to the front
        lie = frame(d1, u1) @ frame(d0, up0).transposed()                                       # rest space -> lying
        q1 = lie.to_quaternion()
        pts = HP['bell'] - np.array(head)
        low = lambda q: float((pts @ np.array(q.to_matrix()).T)[:, 2].min())
        D = lambda M: M.to_3x3() @ rest.to_3x3().inverted()
        q0 = D(old[f0]).to_quaternion()
        qa = Quaternion(LEFT, math.radians(18)) @ q0                                            # it lands on the lip
        p0 = old[f0].translation
        pa = Vector((p0.x + .15, p0.y - .35, -low(qa) + .02))
        mid = Quaternion(d1, math.radians(spin)) @ q1
        pe = Vector((at[0], -at[1], -low(q1))) - lie @ ((Vector((C.BT + C.BM) / 2) * C.UNIT - head)) * 1.0
        pe.z = -low(q1)
        for f in range(f0, N + 1):
            P, t = frames[f], (f - f1) * dt
            if f < f1:
                k = ((f - f0) / (f1 - f0)) ** 2
                q, p = q0.slerp(qa, k), p0.lerp(pa, k)
                p.z = max(p.z, -low(q))
            else:
                k = min(1.0, t / .70)
                e = 1 - (1 - k) ** 2.2
                q = qa.slerp(mid, min(1, e * 1.6)) if e < .45 else qa.slerp(mid, min(1, .45 * 1.6)).slerp(q1, float(sm(.45, 1, e)))
                if k >= 1:                                               # it rocks until it is still
                    s = t - .70
                    q = Quaternion(d1, math.radians(7) * math.exp(-3.2 * s) * math.sin(s * 8.5)) @ q1
                p = pa.lerp(pe, e)
                hop = max(0.0, .42 * math.sin(math.pi * min(t / .26, 1))) + max(0.0, .12 * math.sin(math.pi * min(max(t - .26, 0) / .18, 1)))
                p.z = -low(q) + hop
            M = (q.to_matrix() @ rest.to_3x3()).to_4x4()
            M.translation = p
            move = M @ old[f].inverted()
            P['bell'] = M
            P['shard'] = move @ P['shard']
            for b in ('tongue_1', 'tongue_2'):                           # the clapper falls against the wall that lies below
                if b in P:
                    o = M @ rest.inverted() @ Rg.head[b]
                    axis, k = q @ d0, float(sm(t0, t1 + .10, f / N))
                    want = (axis - UP * .24 * k).normalized()
                    r0 = Rg.rest[b].to_3x3()
                    turn = (Rg.dir[b]).rotation_difference(want)
                    P[b] = Matrix.Translation(o if b == 'tongue_1' else P['tongue_1'] @ Rg.rest['tongue_1'].inverted() @ Rg.head[b]) @ (turn.to_matrix() @ r0).to_4x4()
    return post


A._springs, A._gait = springs, gait


# --- clips -----------------------------------------------------------------------------------------------------------
STANCE = dict(hips_pos=(0, .05, -.12), hips=(7, 0, 0), spine=(6, 0, 1), chest=(4, -3, 0), neck=(4, 0, 0), head=(-6, 5, 5), jaw=(0, 0, 0), foot_L=(.05, .22, 0, 0, 6), foot_R=(.0, -.20, 0, 0, 14),
              ham_L=G(3.48, .95, 8), ham_R=G(3.54, .30, 4))
CLOTH = {'*': dict(stiffness=30, damping=5, gravity=.35, inertia=.6, floor=.12),
         'skirt': dict(stiffness=30, damping=5.5, gravity=.12, inertia=.55, floor=.14, collide=.42),
         'cope': dict(stiffness=26, damping=5, gravity=.36, inertia=.55, floor=.16),
         'pipe': dict(stiffness=900, damping=34, gravity=0, inertia=.25, floor=-99),
         'tongue': dict(stiffness=16, damping=1.0, gravity=.85, inertia=.7, floor=-99),
         'sleeve': dict(stiffness=26, damping=4, gravity=.85, inertia=.6, floor=.1),
         'link': dict(stiffness=22, damping=2.4, gravity=.97, inertia=.9, floor=.12),
         'gut': dict(stiffness=110, damping=9, gravity=.03, inertia=.4, floor=-99)}


def cloth(calm=0.0, **k):
    """CLOTH with changes. calm: wind from behind; soaked wool hardly streams at the speed that A._springs assumes for a cape."""
    w = dict(wind=(0, calm, 0)) if calm else {}
    return {n: {**v, **w, **k.get(n, {})} for n, v in CLOTH.items()}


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


def ev(kind, t, **k):
    return dict(type=kind, t=round(t, 4), **k)


RIGHT, LEFT_, GROUND, CHEST, HEAD = 'Socket_RightHand', 'Socket_LeftHand', 'Socket_Ground', 'Socket_Chest', 'Socket_Head'


def attack(windup, active, recover, *more, cancel=.76):
    T = windup + active + recover
    return [ev('hit_start', windup / T), ev('hit_end', (windup + active) / T), ev('cancel_window', cancel, end=1.0), *more]


def cue(t, name, socket=CHEST):
    return ev('sfx_cue', t, id=name, socket=socket)


def thud(t, socket=GROUND):
    return ev('footstep', t, socket=socket)


def boom(t, name, socket=GROUND):
    return ev('vfx_spawn', t, id=name, socket=socket)


def clips():
    out = []

    def clip(name, sec, keys, **k):
        k.setdefault('base', STANCE)
        k.setdefault('springs', CLOTH)
        out.append(Act(name, sec, keys, **k))
        return out[-1]

    # one drowned breath: he is hauled up between the crutches, hangs, and runs out of air
    clip('idle', 3.2, [
        (0, dict(hips_pos=(.03, .05, -.17), hips=(8, 0, 1), spine=(8, 0, 1), chest=(7, -3, 1), neck=(8, 0, 0), head=(-4, 5, 6), jaw=(2, 0, 0))),
        (.30, dict(hips_pos=(-.04, .02, -.06), hips=(5, 1, -1), spine=(1, -1, -1), chest=(-5, -4, -2), neck=(-2, 0, 0), head=(-14, 2, 0), jaw=(14, 0, 0), clavicle_L=(0, 0, 9), clavicle_R=(0, 0, 11), pray_L=(4, 0, 0), pray_R=(4, 0, 0))),
        (.46, dict(hips_pos=(-.06, .02, -.05), hips=(5, 2, -1), spine=(0, -1, -2), chest=(-7, -4, -2), neck=(-3, 0, 0), head=(-17, -4, -4), jaw=(17, 0, 0), clavicle_L=(0, 0, 10), clavicle_R=(0, 0, 12), pray_L=(5, 0, 0), pray_R=(5, 0, 0))),
        (.72, dict(hips_pos=(.02, .06, -.16), hips=(8, -1, 1), spine=(8, 1, 1), chest=(6, -1, 1), neck=(7, 0, 0), head=(-2, -4, -5), jaw=(5, 0, 0)))],
        loop=True, overlap=.18, noise=.5, bell=1.6, springs=cloth(tongue=dict(inertia=1.1)))

    # four beats: hammer, foot, hammer, foot. The hump rolls over the crutch that carries it.
    st = 4.2
    clip('walk', 1.2, [
        (0, dict(hips_pos=(.10, .10, -.22), hips=(12, 7, 3), spine=(8, -4, -3), chest=(6, -9, -7), neck=(4, 3, 0), head=(-10, 6, 6))),
        (.12, dict(hips_pos=(.13, .10, -.25), hips=(13, 4, 4), spine=(9, -5, -2), chest=(7, -13, -4), head=(-9, 9, 5))),
        (.30, dict(hips_pos=(.02, .10, -.12), hips=(10, -3, 1), spine=(7, -2, 3), chest=(4, -7, 5), head=(-13, 7, -3))),
        (.50, dict(hips_pos=(-.10, .10, -.22), hips=(12, -7, -3), spine=(8, 4, 3), chest=(6, 9, 7), neck=(4, -3, 0), head=(-10, -6, -6))),
        (.62, dict(hips_pos=(-.13, .10, -.25), hips=(13, -4, -4), spine=(9, 5, 2), chest=(7, 13, 4), head=(-9, -9, -5))),
        (.80, dict(hips_pos=(-.02, .10, -.12), hips=(10, 3, -1), spine=(7, 2, -3), chest=(4, 7, -5), head=(-13, -7, 3)))],
        loop=True, base={**STANCE, 'foot_L': (0, .1, 0, 0, 6), 'foot_R': (0, .1, 0, 0, 8), 'ham_L': G(3.45, .75, 6), 'ham_R': G(3.5, .75, 6)}, overlap=.06, bell=1.0,
        gait=dict(stride=st, lift=.34, duty=.46, width=1.05, heel=42, toe=10, ph={'_L': 0, '_R': .5}), crutch=dict(stride=st, duty=.60, lift=1.0, L=.78, R=.28), springs=cloth(calm=.40),
        events=[thud(0), thud(.22, LEFT_), thud(.5), thud(.72, RIGHT)])

    # both crutches ahead, then the whole swollen body swings through between them
    st = 5.8
    clip('run', .966, [
        (0, dict(hips_pos=(0, -.25, -.18), hips=(26, 0, 0), spine=(12, 0, 0), chest=(10, 0, 0), neck=(0, 0, 0), head=(-30, 0, 0))),
        (.22, dict(hips_pos=(0, .15, .02), hips=(14, 0, 0), spine=(8, 0, 0), chest=(2, 0, 0), neck=(0, 0, 0), head=(-22, 0, 0))),
        (.50, dict(hips_pos=(0, .55, -.30), hips=(-2, 0, 0), spine=(2, 0, 0), chest=(-6, 0, 0), neck=(2, 0, 0), head=(-8, 0, 0))),
        (.74, dict(hips_pos=(0, .20, -.20), hips=(12, 0, 0), spine=(8, 0, 0), chest=(4, 0, 0), neck=(0, 0, 0), head=(-20, 0, 0)))],
        loop=True, base={**STANCE, 'foot_L': (0, .25, 0, 0, 8), 'foot_R': (0, .25, 0, 0, 8), 'ham_L': G(3.3, .9, 8), 'ham_R': G(3.3, .9, 8)}, overlap=.05, bell=.9,
        gait=dict(stride=st, lift=.45, duty=.34, width=1.0, heel=45, toe=12, ph={'_L': .52, '_R': .44}), crutch=dict(stride=st, duty=.46, lift=1.5, L=0, R=.94), springs=cloth(calm=.72),
        events=[thud(0, LEFT_), thud(.06, RIGHT), thud(.48), thud(.56)])

    # sweep: the right crutch goes back behind him until the whole trunk is wound up, then the bell rakes the floor from right to left
    T = .85 + .12 + .75
    plant = G(3.3, 1.3, 14)
    lift = dict(hips_pos=(.12, .0, -.20), hips=(8, -8, 2), spine=(6, -8, 0), chest=(2, -12, 4), head=(-8, 14, 2), ham_L=plant, ham_R=F(4.4, -1.2, 2.2, (.4, .9, .1)))
    wound = dict(hips_pos=(.18, -.18, -.38), hips=(6, -26, 5), spine=(4, -20, 4), chest=(-6, -24, 9), neck=(0, 14, 0), head=(-10, 40, 0), jaw=(16, 0, 0), foot_L=(.15, .55, 0, 0, -4), foot_R=(.05, -.55, 0, 0, 30), ham_L=plant, ham_R=F(3.65, -3.1, 4.6, (.55, .75, .15)))
    coil = {**wound, 'hips_pos': (.20, -.26, -.46), 'hips': (6, -30, 6), 'chest': (-8, -29, 11), 'jaw': (22, 0, 0), 'ham_R': F(3.2, -3.45, 5.0, (.62, .68, .15))}
    go = dict(hips_pos=(.10, .10, -.46), hips=(14, -14, 2), spine=(12, -10, 0), chest=(10, -14, 0), neck=(0, 8, 0), head=(-16, 26, 0), jaw=(24, 0, 0), foot_L=(.15, .75, 0, 0, -4), foot_R=(.05, -.55, 0, -12, 30), ham_L=plant, ham_R=F(5.6, .3, 1.5, (-.1, 1, 0)))
    hit = {**go, 'hips_pos': (.02, .32, -.52), 'hips': (20, 4, 0), 'spine': (15, 0, 0), 'chest': (15, 0, -2), 'head': (-22, 10, 0), 'ham_R': F(3.9, 4.0, .9, (-.8, .6, 0))}
    mid = {**hit, 'hips': (20, 14, -1), 'spine': (15, 10, -1), 'chest': (15, 13, -4), 'head': (-20, -8, 0), 'ham_R': F(-.3, 5.6, .8, (-1, -.05, 0))}
    far = {**hit, 'hips_pos': (-.06, .28, -.50), 'hips': (17, 26, -2), 'spine': (12, 20, -2), 'chest': (11, 24, -6), 'head': (-16, -20, 0), 'ham_R': F(-3.6, 4.3, 1.0, (-.65, -.75, .1))}
    past = {**far, 'hips_pos': (-.14, .16, -.42), 'hips': (13, 32, -3), 'spine': (9, 25, -3), 'chest': (6, 30, -8), 'head': (-12, -30, 0), 'jaw': (12, 0, 0), 'ham_R': F(-4.6, 2.6, 1.7, (-.2, -.95, .2)), 'ham_L': plant}
    drag = {**STANCE, 'hips_pos': (-.05, .14, -.30), 'hips': (12, 14, 0), 'spine': (9, 10, 0), 'chest': (8, 12, -2), 'head': (-10, -10, 2), 'ham_L': plant, 'ham_R': F(1.0, 3.6, 1.2, (-.5, .8, .1)), 'foot_L': (.1, .6, 0, 0, 0)}
    clip('attack1', T, [(0, {}), (.12, lift, 'inout'), (.26, wound, 'out'), (.40, coil, 'inout'), (.455, go, 'in'), (.494, hit, 'linear'), (.530, mid, 'linear'), (.564, far, 'linear'), (.63, past, 'out'), (.72, {**past, 'hips_pos': (-.13, .16, -.48), 'jaw': (6, 0, 0)}, 'inout'), (.86, drag, 'inout'), (1, {}, 'inout')],
         overlap=.02, events=attack(.85, .12, .75, cue(.02, 'boss.windup'), cue(.45, 'boss.sweep', RIGHT), thud(.44), boom(.53, 'impactring', RIGHT)))

    # bell slam: rears up until both hammers hang over him, holds, and comes down four metres ahead
    T = 1.15 + .10 + 1.0
    dip = dict(hips_pos=(0, .05, -.55), hips=(18, 0, 0), spine=(14, 0, 0), chest=(12, 0, 0), neck=(8, 0, 0), head=(4, 0, 0), ham_L=G(3.4, 1.4, 10), ham_R=G(3.4, 1.1, 10))
    heave = dict(hips_pos=(0, -.10, -.08), hips=(-2, 0, 0), spine=(-6, 0, 0), chest=(-10, 0, 0), head=(-14, 0, 0), jaw=(16, 0, 0), ham_L=F(5.3, 1.0, 5.0, (0, 1, .1)), ham_R=F(5.4, .7, 4.7, (0, 1, .1)), foot_L=(.1, .35, 0, 0, 10), foot_R=(.1, -.35, 0, 0, 16))
    rear = dict(hips_pos=(0, -.30, .02), hips=(-13, 0, 0), spine=(-15, 0, 0), chest=(-18, 0, 0), neck=(-8, 0, 0), head=(-10, 0, 0), jaw=(30, 0, 0), ham_L=F(3.5, .3, 8.8, (0, 1, .1)), ham_R=F(3.8, .1, 8.5, (0, 1, .1)), foot_L=(.12, .35, 0, 0, 12), foot_R=(.12, -.40, 0, 0, 18), pray_L=(16, 0, 0), pray_R=(16, 0, 0))
    hold = {**rear, 'hips_pos': (0, -.38, .04), 'hips': (-15, 0, 0), 'spine': (-17, 0, 0), 'chest': (-21, 0, 0), 'ham_L': F(3.2, -.5, 9.0, (0, .95, .3)), 'ham_R': F(3.6, -.7, 8.7, (0, .95, .3)), 'shake': .03}
    fall = dict(hips_pos=(0, .20, -.25), hips=(10, 0, 0), spine=(6, 0, 0), chest=(4, 0, 0), head=(-16, 0, 0), jaw=(34, 0, 0), ham_L=F(1.7, 4.3, 6.4, (0, .75, -.65)), ham_R=F(1.8, 4.1, 6.2, (0, .75, -.65)), foot_L=(.12, .55, 0, 0, 10), foot_R=(.12, -.35, 0, -14, 16))
    slam = dict(hips_pos=(0, .34, -.26), hips=(23, 0, 0), spine=(16, 0, 0), chest=(14, 0, 0), neck=(-4, 0, 0), head=(-30, 0, 0), jaw=(34, 0, 0), ham_L=F(1.30, 5.45, .9, (0, .02, -1), 0, 1), ham_R=F(1.45, 5.05, .9, (0, .02, -1), 0, 1), foot_L=(.12, .60, 0, 0, 10), foot_R=(.12, -.35, 0, -30, 16))
    over = {**slam, 'hips_pos': (0, .40, -.44), 'hips': (27, 0, 0), 'spine': (18, 0, 0), 'chest': (17, 0, 0), 'head': (-32, 0, 0), 'jaw': (18, 0, 0)}
    rest_ = {**slam, 'hips_pos': (0, .32, -.36), 'hips': (23, 0, 0), 'spine': (16, 0, 0), 'chest': (14, 0, 2), 'head': (-24, 0, 6), 'jaw': (8, 0, 0)}
    haul = dict(hips_pos=(0, .20, -.34), hips=(15, 4, 0), spine=(11, 4, 0), chest=(8, 5, 0), head=(-10, -4, 4), foot_L=(.1, .45, 0, 0, 8), ham_L=F(2.6, 3.0, 1.0, (0, .8, .6), .4, .8), ham_R=F(2.9, 2.2, 1.3, (0, .9, .4), .5, .3))
    haul2 = {**haul, 'ham_L': F(2.6, 3.4, 1.3, (0, .75, -.65), .3, .5), 'ham_R': F(2.9, 2.6, 1.6, (0, .9, -.4), .4, .2)}
    clip('attack2', T, [(0, {}), (.11, dip, 'inout'), (.22, heave, 'in'), (.33, rear, 'out'), (.44, hold, 'inout'), (.478, fall, 'in'), (.511, slam, 'linear'), (.545, over, 'out'), (.62, rest_, 'inout'), (.74, {**rest_, 'hips_pos': (0, .32, -.40)}, 'inout'), (.88, haul2, 'inout'), (1, {}, 'inout')],
         overlap=.015, events=attack(1.15, .10, 1.0, cue(.02, 'boss.windup'), cue(.505, 'boss.slam', GROUND), boom(.511, 'impactring', RIGHT), thud(.511, RIGHT), cancel=.8))

    # chains: sets both bells down behind him, leans into the chains until everything shakes, and rips them forward out of the floor
    T = .95 + .10 + .80
    low = dict(hips_pos=(0, .10, -.50), hips=(16, 0, 0), spine=(12, 0, 0), chest=(10, 0, 0), neck=(4, 0, 0), head=(-14, 0, 0), jaw=(8, 0, 0), ham_L=F(4.0, -.6, 1.3, (.1, .8, -.5), .5), ham_R=F(4.0, -1.0, 1.5, (.1, .8, -.5), .5))
    bite = dict(hips_pos=(0, .45, -.42), hips=(25, 0, 0), spine=(15, 0, 0), chest=(11, 0, 0), neck=(0, 0, 0), head=(-34, 0, 0), jaw=(18, 0, 0), foot_L=(.18, .80, 0, 0, 12), foot_R=(.18, -.45, 0, -18, 20), ham_L=F(3.45, -1.75, .8, (.1, .35, -.93), 0, 1), ham_R=F(3.3, -2.0, .8, (.1, .35, -.93), 0, 1))
    pull = {**bite, 'hips_pos': (0, .74, -.46), 'hips': (30, 0, 0), 'spine': (17, 0, 0), 'chest': (13, 0, 0), 'head': (-44, 0, 0), 'jaw': (30, 0, 0), 'shake': .035}
    rip = dict(hips_pos=(0, .10, -.30), hips=(4, 0, 0), spine=(0, 0, 0), chest=(-6, 0, 0), head=(-20, 0, 0), jaw=(34, 0, 0), foot_L=(.18, .80, 0, 0, 12), foot_R=(.18, -.45, 0, 0, 20), ham_L=F(5.0, .6, 5.4, (.1, .9, .4)), ham_R=F(5.1, .4, 5.2, (.1, .9, .4)))
    cast = dict(hips_pos=(0, .35, -.36), hips=(14, 0, 0), spine=(9, 0, 0), chest=(8, 0, 0), head=(-26, 0, 0), jaw=(34, 0, 0), foot_L=(.18, .80, 0, 0, 12), foot_R=(.18, -.45, 0, -14, 20), ham_L=F(2.2, 5.2, 4.4, (0, .35, .94)), ham_R=F(1.5, 5.4, 3.6, (0, .35, .94)))
    down = {**cast, 'hips_pos': (0, .42, -.50), 'hips': (22, 0, 0), 'spine': (14, 0, 0), 'chest': (14, 4, 0), 'head': (-30, 0, 0), 'jaw': (18, 0, 0), 'ham_L': F(1.8, 5.0, 1.0, (0, .75, .6), 0, .9), 'ham_R': F(1.4, 5.0, 1.0, (0, .75, .6), 0, .9)}
    clip('attack3', T, [(0, {}), (.13, low, 'inout'), (.24, bite, 'inout'), (.43, pull, 'inout'), (.478, rip, 'in'), (.514, cast, 'linear'), (.575, down, 'out'), (.70, {**down, 'hips_pos': (0, .38, -.46), 'jaw': (6, 0, 0)}, 'inout'), (.86, haul, 'inout'), (1, {}, 'inout')],
         overlap=.015, events=attack(.95, .10, .80, cue(.02, 'boss.windup'), cue(.25, 'boss.chains', RIGHT), cue(.50, 'boss.slam', GROUND), boom(.514, 'chainline', GROUND), thud(.57, RIGHT)))

    # toll: right, left, then both hammers against his own bell
    T = 1.3 + 1.6 + .9
    k1, k2, k3 = (math.floor(x * 30 + .01) / 30 / T for x in (1.3, 2.05, 2.8))      # on whole frames, else the blow is never drawn
    wide = lambda s: F(5.4, 1.4, 4.8, (-.35, .93, 0)) if s else F(5.2, 1.0, 5.4, (-.35, .93, 0))
    blow = F(1.80, 2.20, 3.35, (-.82, -.56, -.05))
    back = F(3.2, 2.9, 3.9, (-.88, -.40, 0))
    open_ = dict(hips_pos=(.12, -.05, -.16), hips=(-3, -8, 3), spine=(-6, -6, 3), chest=(-12, -10, 6), neck=(-6, 4, 0), head=(-14, 10, 6), jaw=(14, 0, 0), ham_L=G(3.2, 1.2, 14), ham_R=wide(0), foot_L=(.12, .40, 0, 0, 10), foot_R=(.12, -.35, 0, 0, 18))
    hitR = dict(hips_pos=(.18, -.12, -.24), hips=(-4, 4, 2), spine=(-6, 6, 3), chest=(-12, 8, 6), neck=(-12, 0, 0), head=(-30, 0, 8), jaw=(36, 0, 0), bell=(-4, 0, 11), ham_L=G(3.2, 1.2, 14), ham_R=blow, foot_L=(.12, .40, 0, 0, 10), foot_R=(.12, -.35, 0, 0, 18))
    ringR = {**hitR, 'ham_R': back, 'bell': (3, 0, -9), 'jaw': (28, 0, 0), 'hips_pos': (.16, -.08, -.20)}
    openL = dict(hips_pos=(-.12, -.05, -.16), hips=(-3, 8, -3), spine=(-6, 6, -3), chest=(-12, 10, -6), neck=(-6, -4, 0), head=(-14, -10, -6), jaw=(16, 0, 0), ham_R=G(3.2, 1.1, 14), ham_L=wide(0), foot_L=(.12, .40, 0, 0, 10), foot_R=(.12, -.35, 0, 0, 18))
    hitL = dict(hips_pos=(-.18, -.12, -.24), hips=(-4, -4, -2), spine=(-6, -6, -3), chest=(-12, -8, -6), neck=(-12, 0, 0), head=(-30, 0, -8), jaw=(36, 0, 0), bell=(-4, 0, -11), ham_R=G(3.2, 1.1, 14), ham_L=blow, foot_L=(.12, .40, 0, 0, 10), foot_R=(.12, -.35, 0, 0, 18))
    both = dict(hips_pos=(0, -.30, -.06), hips=(-10, 0, 0), spine=(-11, 0, 0), chest=(-16, 0, 0), neck=(-8, 0, 0), head=(-16, 0, 0), jaw=(22, 0, 0), ham_R=F(5.2, .6, 6.0, (-.3, .95, 0)), ham_L=F(5.2, .6, 6.0, (-.3, .95, 0)), foot_L=(.14, .45, 0, 0, 10), foot_R=(.14, -.40, 0, 0, 18))
    crash = dict(hips_pos=(0, -.16, -.34), hips=(-4, 0, 0), spine=(-4, 0, 0), chest=(-10, 0, 0), neck=(-14, 0, 0), head=(-36, 0, 0), jaw=(42, 0, 0), bell=(5, 0, 0), shard=(-14, 0, 0), ham_R=blow, ham_L=blow, foot_L=(.14, .45, 0, 0, 10), foot_R=(.14, -.40, 0, 0, 18))
    clip('special1', T, [(0, {}), (.10, {**mix(STANCE, open_, .5), 'ham_R': F(4.6, 1.0, 2.6, (-.1, 1, 0))}, 'inout'), (.20, open_, 'out'), (.30, {**open_, 'chest': (-15, -13, 8), 'ham_R': F(5.5, .6, 5.7, (-.3, .95, 0))}, 'inout'),
                         (k1, hitR, 'in'), (k1 + .035, ringR, 'out'), (k1 + .085, mix(ringR, openL, .55), 'inout'), (k2 - .045, {**openL, 'chest': (-15, 13, -8)}, 'out'), (k2, hitL, 'in'), (k2 + .035, {**hitL, 'ham_L': back, 'bell': (3, 0, 9), 'jaw': (28, 0, 0)}, 'out'),
                         (k2 + .09, mix(hitL, both, .6), 'inout'), (k3 - .045, both, 'out'), (k3, crash, 'in'), (k3 + .035, {**crash, 'ham_R': back, 'ham_L': back, 'bell': (-5, 0, 0), 'shake': .03}, 'out'),
                         (.83, dict(hips_pos=(0, .10, -.42), hips=(12, 0, 2), spine=(10, 0, 0), chest=(6, 0, 0), head=(4, 6, 8), jaw=(10, 0, 0), ham_R=F(3.4, 1.8, 1.2, (.1, .95, .2), .6, .6), ham_L=F(3.4, 1.9, 1.2, (.1, .95, .2), .6, .6)), 'inout'), (1, {}, 'inout')],
         overlap=.012, bell=.5, events=attack(1.3, 1.6, .9, cue(.02, 'boss.windup'), *[cue(k, 'boss.toll') for k in (k1, k2, k3)], *[boom(k, 'bosstoll', CHEST) for k in (k1, k2, k3)], cancel=.86))

    # cinder rain: arms to the sky, the bell open like a mouth. It holds him up there and shakes him.
    T = .9 + 2.4 + .8
    gather = dict(hips_pos=(0, .05, -.62), hips=(20, 0, 0), spine=(16, 0, 0), chest=(14, 0, 0), neck=(10, 0, 0), head=(12, 0, 0), ham_L=F(2.6, 1.8, 1.4, (-.2, .95, 0), .3), ham_R=F(2.6, 1.7, 1.4, (-.2, .95, 0), .3))
    sky = dict(hips_pos=(0, -.34, .04), hips=(-12, 0, 0), spine=(-15, 0, 0), chest=(-20, 0, 0), neck=(-14, 0, 0), head=(-26, 0, 0), jaw=(40, 0, 0), shard=(-10, 0, 0), ham_L=F(4.7, -.4, 8.4, (.1, .95, .3)), ham_R=F(4.9, -.5, 8.1, (.1, .95, .3)), foot_L=(.16, .45, 0, 0, 14), foot_R=(.16, -.45, 0, 0, 20), pray_L=(24, 0, 0), pray_R=(24, 0, 0), shake=.03)
    a = {**sky, 'hips_pos': (.05, -.38, .0), 'chest': (-23, 2, 2), 'head': (-30, 4, 4), 'ham_L': F(4.4, -.7, 8.8, (.1, .95, .3)), 'ham_R': F(5.1, -.4, 7.8, (.1, .95, .3)), 'shake': .055}
    b = {**sky, 'hips_pos': (-.05, -.36, -.03), 'chest': (-18, -2, -2), 'head': (-24, -4, -4), 'ham_L': F(5.0, -.3, 7.9, (.1, .95, .3)), 'ham_R': F(4.5, -.7, 8.6, (.1, .95, .3)), 'shake': .045}
    clip('special2', T, [(0, {}), (.09, gather, 'inout'), (.125, {**gather, 'hips_pos': (0, .04, -.68)}, 'inout'), (.22, sky, 'out'), (.33, a, 'inout'), (.45, b, 'inout'), (.57, a, 'inout'), (.69, b, 'inout'), (.79, {**a, 'shake': .08}, 'inout'),
                         (.87, dict(hips_pos=(0, .18, -.56), hips=(18, 0, 3), spine=(14, 0, 2), chest=(12, 0, 2), neck=(10, 0, 0), head=(10, 8, 10), jaw=(8, 0, 0), ham_L=F(3.2, 2.3, .9, (.1, .9, .3), .5, 1), ham_R=F(3.4, 1.7, .9, (.1, .9, .3), .5, 1)), 'in'),
                         (.93, dict(hips_pos=(0, .14, -.46), hips=(15, 0, 2), spine=(12, 0, 2), chest=(9, 0, 1), head=(4, 6, 8), ham_L=G(3.3, 2.0, 8), ham_R=G(3.5, 1.4, 8)), 'inout'), (1, {}, 'inout')],
         overlap=.03, noise=1.2, bell=1.3, events=attack(.9, 2.4, .8, cue(.02, 'boss.windup'), cue(.20, 'boss.cinder'), boom(.22, 'bosstoll', CHEST), thud(.87), cancel=.9))

    # charge: scrapes the floor like a bull, throws both crutches ahead and swings himself through, twice
    T = 1.0 + .8 + 1.2
    sit = dict(hips_pos=(0, -.45, -.62), hips=(24, 0, 0), spine=(12, 0, 0), chest=(6, 0, 0), neck=(-4, 0, 0), head=(-34, 0, 0), jaw=(12, 0, 0), foot_L=(.15, .30, 0, 0, 12), foot_R=(.15, -.75, 0, -20, 20), ham_L=G(3.4, .4, 8), ham_R=F(3.9, 1.5, 1.2, (0, 1, .1), .6))
    scrape = {**sit, 'hips': (25, -6, 0), 'chest': (7, -8, 3), 'ham_R': F(3.9, -1.7, .6, (.1, .9, -.2), .4, 1)}
    draw = dict(hips_pos=(0, -.75, -.72), hips=(30, 0, 0), spine=(16, 0, 0), chest=(8, 0, 0), neck=(-6, 0, 0), head=(-44, 0, 0), jaw=(34, 0, 0), foot_L=(.15, .30, 0, 0, 12), foot_R=(.15, -.75, 0, -26, 20), ham_L=F(3.9, -1.9, 2.4, (.1, .6, -.75), .1), ham_R=F(4.1, -2.2, 2.6, (.1, .6, -.75), .1), shake=.03)
    throw = dict(hips_pos=(0, .10, -.28), hips=(34, 0, 0), spine=(16, 0, 0), chest=(14, 0, 0), neck=(-6, 0, 0), head=(-44, 0, 0), jaw=(38, 0, 0), foot_L=(.1, -.6, .10, -46, 6), foot_R=(.1, -.9, .16, -54, 8), ham_L=F(2.7, 4.6, 1.2, (0, .95, .3), .2, .8), ham_R=F(2.9, 4.2, 1.0, (0, .95, .3), .2, .8))
    through = dict(hips_pos=(0, .45, .02), hips=(8, 0, 0), spine=(4, 0, 0), chest=(-4, 0, 0), neck=(-4, 0, 0), head=(-20, 0, 0), jaw=(38, 0, 0), foot_L=(.1, 1.2, .55, 10, 6), foot_R=(.1, 1.0, .60, 6, 8), ham_L=F(3.3, -1.0, .6, (0, 1, 0), .4, 1), ham_R=F(3.4, -1.2, .6, (0, 1, 0), .4, 1))
    brake = dict(hips_pos=(0, -.40, -.60), hips=(4, 0, 0), spine=(6, 0, 0), chest=(4, 0, 0), neck=(0, 0, 0), head=(-20, 0, 0), jaw=(26, 0, 0), foot_L=(.18, .95, 0, 14, 12), foot_R=(.18, .55, 0, 10, 16), ham_L=F(2.9, 3.8, .7, (0, 1, .15), .4, 1), ham_R=F(3.1, 3.5, .7, (0, 1, .15), .4, 1))
    sway = dict(hips_pos=(0, .42, -.58), hips=(28, 0, 0), spine=(18, 0, 0), chest=(14, 0, 0), neck=(4, 0, 0), head=(-20, 0, 0), jaw=(10, 0, 0), foot_L=(.18, .95, 0, 0, 12), foot_R=(.18, .20, 0, -14, 16), ham_L=G(2.9, 3.4, 6), ham_R=G(3.1, 3.0, 6))
    clip('special3', T, [(0, {}), (.08, sit, 'inout'), (.15, scrape, 'inout'), (.19, {**sit, 'ham_R': F(3.9, 1.4, 1.4, (0, 1, .1), .5)}, 'inout'), (.26, draw, 'inout'), (.315, {**draw, 'hips_pos': (0, -.85, -.78)}, 'inout'),
                         (.352, throw, 'in'), (.405, through, 'out'), (.465, {**throw, 'foot_L': (.1, -.8, .12, -46, 6), 'foot_R': (.1, -.5, .10, -54, 8)}, 'inout'), (.52, through, 'out'), (.60, brake, 'inout'), (.67, sway, 'out'), (.78, {**sway, 'hips_pos': (0, .30, -.50), 'hips': (22, 0, 2), 'chest': (10, 0, 2)}, 'inout'),
                         (.90, dict(hips_pos=(0, .12, -.30), hips=(13, 0, 0), spine=(10, 0, 0), chest=(7, 0, 0), head=(-8, 0, 4), foot_L=(.1, .5, 0, 0, 8), foot_R=(.05, 0, 0, 0, 14), ham_L=G(3.4, 1.9, 8), ham_R=F(3.7, 1.2, 1.2, (0, 1, .1), .6)), 'inout'), (1, {}, 'inout')],
         overlap=.012, events=attack(1.0, .8, 1.2, cue(.02, 'boss.windup'), cue(.12, 'boss.chains', RIGHT), cue(.32, 'boss.charge'), thud(.352, RIGHT), thud(.41), thud(.465, LEFT_), thud(.53), thud(.60, RIGHT), boom(.60, 'impactring'), cancel=.84))

    # roar: hauls the crutches up at his sides and drives them into the floor; the scream comes with the blow
    T = 1.1 + .2 + .9
    up_ = dict(hips_pos=(0, -.22, .02), hips=(-8, 0, 0), spine=(-10, 0, 0), chest=(-14, 0, 0), neck=(4, 0, 0), head=(6, 0, 0), jaw=(8, 0, 0), ham_L=F(5.0, .4, 4.9, (.2, .8, .5), .15), ham_R=F(5.1, .3, 4.7, (.2, .8, .5), .15), foot_L=(.14, .40, 0, 0, 12), foot_R=(.14, -.40, 0, 0, 18))
    pound = dict(hips_pos=(0, .30, -.60), hips=(18, 0, 0), spine=(8, 0, 0), chest=(-2, 0, 0), neck=(-10, 0, 0), head=(-34, 0, 0), jaw=(44, 0, 0), shard=(-10, 0, 0), ham_L=G(3.9, 1.7, 0), ham_R=G(4.0, 1.5, 0), foot_L=(.14, .45, 0, 0, 12), foot_R=(.14, -.40, 0, -12, 18), pray_L=(20, 0, 0), pray_R=(20, 0, 0))
    yell = {**pound, 'hips_pos': (0, .22, -.36), 'hips': (10, 0, 0), 'spine': (0, 0, 0), 'chest': (-12, 0, 0), 'neck': (-14, 0, 0), 'head': (-34, 0, 0), 'shake': .02}
    clip('roar', T, [(0, {}), (.15, dict(hips_pos=(0, .08, -.48), hips=(17, 0, 0), spine=(14, 0, 0), chest=(12, 0, 0), neck=(10, 0, 0), head=(10, 0, 0)), 'inout'), (.34, up_, 'inout'), (.43, {**up_, 'hips_pos': (0, -.28, .03), 'chest': (-17, 0, 0), 'ham_L': F(5.0, .2, 5.4, (.2, .7, .6), .1), 'ham_R': F(5.1, .1, 5.2, (.2, .7, .6), .1)}, 'inout'),
                     (.5, pound, 'in'), (.56, yell, 'out'), (.66, {**yell, 'head': (-32, 10, 4), 'chest': (-14, 4, 0)}, 'inout'), (.76, {**yell, 'head': (-34, -10, -4), 'chest': (-13, -4, 0), 'jaw': (38, 0, 0)}, 'inout'), (1, {}, 'inout')],
         overlap=.02, noise=1.0, bell=1.4, events=attack(1.1, .2, .9, cue(.44, 'boss.roar', HEAD), thud(.5, RIGHT), thud(.5, LEFT_), boom(.5, 'impactring')))

    # stagger: hangs in the crutches on his knees, the bell bared, and fights for air
    Z = {**STANCE, 'look': .35, 'foot_L': (.20, .10, 0, -26, 14), 'foot_R': (.20, -.55, 0, -40, 20), 'ham_L': G(3.3, 2.3, -10), 'ham_R': G(3.5, 1.7, -14)}
    clip('stun', 1.4, [(0, dict(hips_pos=(.06, .05, -.98), hips=(16, 2, 3), spine=(8, 0, 2), chest=(4, 3, 4), neck=(14, 0, 0), head=(20, 6, 12), jaw=(6, 0, 0), shard=(-8, 0, 0))),
                       (.38, dict(hips_pos=(.0, -.05, -.82), hips=(9, 0, 0), spine=(-3, 0, 0), chest=(-13, 0, 0), neck=(4, 0, 0), head=(0, -4, -4), jaw=(30, 0, 0), shard=(-17, 0, 0), clavicle_L=(0, 0, 12), clavicle_R=(0, 0, 12))),
                       (.55, dict(hips_pos=(-.05, -.03, -.84), hips=(10, -2, -2), spine=(-1, 0, -2), chest=(-10, -3, -4), neck=(8, 0, 0), head=(6, -8, -12), jaw=(24, 0, 0), shard=(-15, 0, 0), clavicle_L=(0, 0, 9), clavicle_R=(0, 0, 9))),
                       (.80, dict(hips_pos=(.02, .06, -1.0), hips=(17, 0, 1), spine=(9, 0, 1), chest=(6, 1, 1), neck=(15, 0, 0), head=(22, 0, 2), jaw=(8, 0, 0), shard=(-8, 0, 0)))],
         loop=True, base=Z, overlap=.10, noise=.5, bell=1.6)

    rec = dict(hips_pos=(-.05, -.22, -.24), hips=(-2, -4, 2), spine=(-6, -5, 3), chest=(-13, -10, 7), neck=(-8, 0, 0), head=(2, -14, -14), jaw=(24, 0, 0), bell=(-6, 0, 6), shard=(-8, 0, 0))
    clip('hit', .366, [(0, mix(STANCE, rec, .3)), (.2, rec, 'out3'), (.5, {**mix(rec, STANCE, .35), 'bell': (5, 0, -5)}, 'inout'), (1, {}, 'inout')], overlap=.012, bell=.6)

    # death: the bell bursts the ribs, drops out of him as he falls on his knees and rolls away; he tries for one more breath with an empty chest and goes over
    # backwards. He may not hide the chest and the loot: the organ breaks flat, ribs and folded hands fall open, and nothing lies higher than 2.6 m.
    T = 3.6
    burst = {**rec, 'hips_pos': (0, -.45, -.10), 'hips': (-10, 0, 2), 'spine': (-14, 0, 2), 'chest': (-20, -4, 4), 'neck': (-14, 0, 0), 'head': (-24, -4, -6), 'jaw': (44, 0, 0), 'shard': (-42, 0, -10), 'bell': (-8, 0, 5), 'ham_L': F(4.6, 1.6, 2.6, (.3, .9, .3), .3), 'ham_R': F(4.8, 1.0, 3.0, (.3, .9, .3), .3), 'foot_L': (.15, .45, 0, 0, 12), 'foot_R': (.15, -.50, 0, 0, 20), 'shake': .04,
             'rib_L': (0, 0, 26), 'rib_R': (0, 0, 20)}
    fold = dict(look=0, hips_pos=(0, .10, -.72), hips=(22, 0, 2), spine=(16, 0, 3), chest=(12, 0, 3), neck=(18, 0, 0), head=(26, 8, 10), jaw=(10, 0, 0), shard=(-26, 0, -6), ham_L=G(3.75, .4, 10), ham_R=G(3.3, 2.2, 10), foot_L=(.20, .15, 0, -26, 14), foot_R=(.20, -.50, 0, -42, 20), rib_L=(0, 0, 62), rib_R=(0, 0, 56), pray_L=(-6, 0, 30), pray_R=(-6, 0, 24))
    gasp = dict(look=.3, hips_pos=(.02, -.10, -.84), hips=(6, 4, -2), spine=(-2, 2, -3), chest=(-8, 4, -4), neck=(-6, 0, 0), head=(-14, -6, -8), jaw=(34, 0, 0), shard=(-30, 0, -8), ham_L=G(3.75, .3, 10), ham_R=G(3.3, 2.0, 20), foot_L=(.20, .15, 0, -20, 14), foot_R=(.20, -.50, 0, -36, 20), rib_L=(0, 0, 50), rib_R=(0, 0, 42), pray_L=(4, 0, 22), pray_R=(6, 0, 16))
    tip = dict(look=0, hips_pos=(.12, .45, -1.05), hips=(-30, 8, -10), spine=(-12, 4, -5), chest=(-10, 4, -5), neck=(6, 0, 0), head=(18, -8, -10), jaw=(22, 0, 0), shard=(-24, 0, -8), ham_L=F(4.0, .9, 2.2, (.2, .7, .7), 0, .2), ham_R=F(4.4, 1.0, 1.4, (.5, .8, 0), 0, .5), foot_L=(.25, 1.35, .1, 0, 16), foot_R=(.25, .80, .1, 0, 24), pipe=16, rib_L=(0, 0, 58), rib_R=(0, 0, 46), pray_L=(-10, 0, 50), pray_R=(-8, 0, 40))
    DEAD = dict(look=0, hips_pos=(.10, 1.75, -1.10), hips=(-87, 2, -6), spine=(-4, 1, -5), chest=(-3, 2, -6), neck=(-8, 0, -10), head=(24, -14, -16), jaw=(30, 0, 0), shard=(-24, 0, -8), ham_L=F(4.3, -1.9, .5, (.75, .5, .1), 0, 1), ham_R=F(4.5, -.9, .5, (.3, .9, .25), 0, 1),
                elb_L=(.5, .30, .8), elb_R=(.5, .10, .9), foot_L=(.45, 3.35, 0, 0, 24), foot_R=(.55, 3.05, 0, 0, 44), pipe=40, rib_L=(0, 0, 112), rib_R=(0, 0, 104), pray_L=(-40, 0, 104), pray_R=(-46, 0, 98), clavicle_L=(-8, 0, 0), clavicle_R=(-8, 0, 0))
    bounce = {**DEAD, 'hips_pos': (.10, 1.72, -.98), 'hips': (-82, 3, -5), 'chest': (2, 8, -6), 'head': (8, -10, -12), 'ham_L': F(4.3, -1.8, .9, (.75, .5, .1), 0, .6), 'ham_R': F(4.5, -.8, .9, (.3, .9, .25), 0, .6), 'rib_L': (0, 0, 98), 'rib_R': (0, 0, 88)}
    clip('death', T, [(0, mix(STANCE, rec, .5)), (.05, burst, 'out3'), (.17, {**burst, 'hips_pos': (0, -.50, -.14), 'head': (-30, 4, 6), 'shake': .06, 'rib_L': (0, 0, 32), 'rib_R': (0, 0, 26)}, 'inout'), (.305, fold, 'in'), (.35, {**fold, 'hips_pos': (0, .13, -.78), 'chest': (14, 0, 3)}, 'out'),
                      (.48, gasp, 'inout'), (.545, {**gasp, 'hips': (0, 6, -4), 'chest': (-11, 5, -5), 'head': (-20, -6, -8), 'rib_L': (0, 0, 40), 'rib_R': (0, 0, 32)}, 'inout'), (.62, tip, 'in'), (.694, DEAD, 'in'), (.735, bounce, 'out'), (.79, DEAD, 'in'), (1, DEAD)],
         overlap=.02, bell=.7, post=both_of(pinned(.56, .70), fallen_bell(.25, .305)), springs=cloth(skirt=dict(collide=.42, gravity=.5, floor=.16), cope=dict(gravity=.75, floor=.20)),
         events=[cue(.01, 'boss.death'), boom(.05, 'bosstoll', CHEST), thud(1.1 / T), boom(.305, 'impactring'), cue(.60, 'boss.chains', LEFT_), thud(2.5 / T), boom(.694, 'impactring')])

    # out of the black water. The game lifts him by 7.3 (1 - t)^2 while this plays, so the hammers bite the rim and stay there.
    rim = lambda t: 7.3 * (1 - t) ** 2
    hang = lambda t, s, **k: {**dict(ham_L=F(3.9, 1.3, rim(t) + .55, (-.1, 1, 0), 1), ham_R=F(4.0, 1.0, rim(t) + .55, (-.1, 1, 0), 1), foot_L=(0, .1, -.25, -30, 6), foot_R=(0, -.1, -.35, -34, 8)), **k}
    ball = dict(look=0, hips_pos=(0, .1, -.45), hips=(18, 0, 0), spine=(16, 0, 0), chest=(14, 0, 0), neck=(16, 0, 0), head=(26, 0, 0))
    keys = [(0, {**ball, 'ham_L': F(2.4, .9, 8.4, (0, .8, .6)), 'ham_R': F(2.2, .6, 7.2, (0, .8, .6)), 'foot_L': (0, .1, -.3, -36, 6), 'foot_R': (0, -.1, -.4, -40, 8)}),
            (.10, {**ball, 'ham_L': F(3.4, 1.5, 9.2, (0, .9, .4)), 'ham_R': F(2.4, .8, 7.6, (0, .8, .6)), 'foot_L': (0, .1, -.3, -36, 6), 'foot_R': (0, -.1, -.4, -40, 8)}, 'out'), (.18, {**ball, **hang(.18, 0, ham_R=F(3.6, 1.4, 7.6, (0, .9, .4)))}, 'in'), (.27, {**ball, **hang(.27, 0)}, 'in')]
    for t, f in ((.36, .15), (.45, .35), (.54, .55), (.63, .75), (.72, .92)):
        pose = mix({**ball, 'hips_pos': (0, .1, -.45)}, dict(look=1, hips_pos=(0, .15, -.30), hips=(16, 0, 0), spine=(10, 0, 0), chest=(4, 0, 0), neck=(2, 0, 0), head=(-10, 0, 0)), f)
        w = .10 * math.sin(t * 34)
        pose['hips'] = (pose['hips'][0], w * 40, w * 50)
        k = {x: tuple(np.array(v) * (1 - f)) for x, v in dict(foot_L=(0, .1, -.25, -30, 6), foot_R=(0, -.1, -.35, -34, 8)).items()}
        keys.append((t, {**pose, **hang(t, 0), **k, 'jaw': (16 * f, 0, 0)}, 'linear' if t > .4 else 'inout'))
    keys += [(.82, dict(hips_pos=(0, .15, -.42), hips=(18, 0, 2), spine=(12, 0, 2), chest=(8, 0, 2), neck=(8, 0, 0), head=(6, 6, 8), ham_L=(3.9, 1.3, rim(.82) + .55, -.1, 1, 0, 1, .3), ham_R=(4.0, 1.0, rim(.82) + .55, -.1, 1, 0, 1, .3)), 'inout'),
             (.92, dict(hips_pos=(0, .10, -.30), hips=(12, 0, 0), spine=(9, 0, 0), chest=(6, 0, 0), neck=(4, 0, 0), head=(0, 3, 4), ham_L=G(3.9, 1.3, 6), ham_R=G(4.0, 1.0, 6)), 'inout'), (1, dict(ham_L=G(3.8, 1.1, 8), ham_R=G(3.9, .6, 4)), 'inout')]
    clip('spawn', 3.2, keys, overlap=.02, noise=.8, springs={k: {**v, 'floor': -99, 'inertia': v['inertia'] * .3, 'gravity': max(v['gravity'], .5) if k in ('skirt', 'cope') else v['gravity']} for k, v in CLOTH.items()},
         events=[cue(.0, 'enemy.emerge', GROUND), boom(.10, 'gravespawn', GROUND), thud(.18, LEFT_), thud(.27, RIGHT), cue(.30, 'boss.chains', LEFT_), cue(.60, 'boss.intro', HEAD)])
    return out


# --- weights ---------------------------------------------------------------------------------------------------------
class Groups:
    """Writes weights: at most four per vertex, normalised."""

    def __init__(self, lo):
        self.lo, self.vg = lo, lo.vertex_groups

    def put(self, idx, W):
        for g in self.vg:
            g.remove([int(i) for i in idx])
        keys = list(W)
        M = np.stack([np.broadcast_to(W[k], (len(idx),)) for k in keys], 1).astype(float)
        cut = np.sort(M, 1)[:, -4][:, None] if M.shape[1] > 4 else 0
        M = np.where((M < cut) | (M < .02), 0, M)
        M /= np.maximum(M.sum(1, keepdims=True), 1e-9)
        for c, k in enumerate(keys):
            for i, w in zip(idx, M[:, c]):
                if w > 0:
                    self.vg[k].add([int(i)], float(w), 'REPLACE')


def dress(lo, part, names, p):
    """Vestments: p in model units. Skirt and stole share the seven chains of the skirt, the cope has three of its own."""
    g = Groups(lo)

    def skirted(q):
        z = q[:, 2]
        a = np.degrees(np.arctan2(q[:, 0], -(q[:, 1] - .09))) % 360
        order = sorted(C.SKIRT, key=lambda k: C.SKIRT[k] % 360)
        ang = np.array([C.SKIRT[k] % 360 for k in order])
        side = {k: np.zeros(len(q)) for k in order}
        for i, k in enumerate(order):
            j = (i + 1) % len(order)
            lo_, hi_ = ang[i], ang[j] + (360 if j == 0 else 0)
            for w in (0, 360):
                f = (a + w - lo_) / (hi_ - lo_)
                on = (f >= 0) & (f < 1)
                s = sm(0, 1, f[on])
                side[k][on] += 1 - s
                side[order[j]][on] += s
        down, second = sm(.98, .62, z), sm(.62, .30, z)
        W = {'hips': (1 - down) * sm(1.22, 1.02, z), 'spine': (1 - down) * sm(1.02, 1.22, z)}
        for k in order:
            W[f'skirt{k}_1'], W[f'skirt{k}_2'] = side[k] * down * (1 - second), side[k] * down * second
        return W
    idx = np.nonzero(part == names.index('skirt'))[0]
    g.put(idx, skirted(p[idx]))
    for s in 'LR':
        idx = np.nonzero(part == names.index('stole' + s))[0]
        q = p[idx]
        f = sm(1.25, .98, q[:, 2])
        W = {k: w * f for k, w in skirted(q).items()}
        ch = sm(1.05, 1.55, q[:, 2])
        W['spine'] = W['spine'] + (1 - f) * (1 - ch)
        W['chest'] = (1 - f) * ch
        rib = .9 * sm(1.02, 1.30, q[:, 2]) * sm(2.02, 1.84, q[:, 2])
        W = {k: w * (1 - rib) for k, w in W.items()} | {'rib_' + s: rib}
        g.put(idx, W)
    idx = np.nonzero(part == names.index('head'))[0]                         # the jaw parts from the skull in the middle of the mouth
    M = Matrix.LocRotScale(Vector(C.HEAD_AT), Euler((math.radians(-C.HEAD_UP), 0, math.radians(C.HEAD_YAW))), Vector((C.HEAD_K,) * 3)).inverted()
    q = np.column_stack([p[idx], np.ones(len(idx))]) @ np.array(M)[:3].T
    w = sm(C.MOUTH_Z + .012, C.MOUTH_Z - .026, q[:, 2]) * sm(.025, -.025, q[:, 1])
    g.put(idx, dict(head=1 - w, jaw=w))
    idx = np.nonzero(part == names.index('cope'))[0]
    q = p[idx]
    z = q[:, 2]
    side = np.clip(q[:, 0] / np.interp(z, [.1, .5, 1.0, 1.5, 2.1], [.80, .74, .66, .64, .62]), -1, 1)
    c = np.exp(-(side / .42) ** 2)
    W = {'chest': sm(1.62, 1.98, z)}
    free = 1 - W['chest']
    r1, r2 = sm(1.12, 1.45, z), sm(.42, .82, z)
    for k, w in (('L', (1 - c) * (side > 0)), ('C', c), ('R', (1 - c) * (side <= 0))):
        W[f'cope{k}_1'], W[f'cope{k}_2'], W[f'cope{k}_3'] = w * free * r1, w * free * (1 - r1) * r2, w * free * (1 - r2)
    for s, m in SIDES:                                                    # it is nailed to the shoulders
        W['clavicle_' + s] = .5 * sm(.34, .62, q[:, 0] * m) * W['chest']
    W['chest'] = W['chest'] - W['clavicle_L'] - W['clavicle_R']
    g.put(idx, W)


def pieces(lo, on):
    """Lowest vertex number of the connected piece of every vertex."""
    e = edges(lo)
    root = np.arange(len(on))
    e = e[on[e[:, 0]]]
    while True:
        low = np.minimum(root[e[:, 0]], root[e[:, 1]])
        new = root.copy()
        np.minimum.at(new, e[:, 0], low)
        np.minimum.at(new, e[:, 1], low)
        new = new[new]
        if (new == root).all():
            return root
        root = new


def gates(lo, part, names, p):
    """The ribs open on two hinges; the chains that lie over the bell go with them, link by link."""
    g = Groups(lo)
    i = names.index('ribs')
    for s, m in SIDES:
        g.put(np.nonzero((part == i) & (p[:, 0] * m > 0))[0], {'rib_' + s: 1.0})
        on = part == names.index('yoke' + s)
        root = pieces(lo, on)
        for r in np.unique(root[on]):
            idx = np.nonzero(on & (root == r))[0]
            w = float(sm(2.10, 1.86, p[idx, 2].mean()))
            g.put(idx, {'chest': 1 - w, 'rib_' + s: w})


def ride(lo, part, names, p, what, src='trunk'):
    """Things fixed to the flesh move with the skin below them, every loose piece as one rigid body."""
    base = np.nonzero(part == names.index(src))[0]
    kd = KDTree(len(base))
    for i in base:
        kd.insert(p[i], int(i))
    kd.balance()
    on = np.isin(part, [names.index(n) for n in what])
    root = pieces(lo, on)
    vs, g = lo.data.vertices, Groups(lo)
    names_ = [v.name for v in lo.vertex_groups]
    for r in np.unique(root[on]):
        idx = np.nonzero(on & (root == r))[0]
        d = np.array([kd.find(p[i])[2] for i in idx])
        acc = {}
        for i in idx[np.argsort(d)[:max(3, len(idx) // 4)]]:              # where it is fixed
            for _, j, _ in kd.find_n(p[i], 3):
                for x in vs[j].groups:
                    acc[names_[x.group]] = acc.get(names_[x.group], 0) + x.weight
        g.put(idx, dict(sorted(acc.items(), key=lambda x: -x[1])[:4]))


class Skin:
    """The bound mesh in numpy: positions per frame without a depsgraph."""

    def __init__(self, arm, lo):
        self.p = np.column_stack([co(lo), np.ones(len(lo.data.vertices))])
        self.part = get_attr(lo, 'mg_part')
        self.names = [m['name'] for m in json.loads(lo['mg_parts'])]
        g = [v.name for v in lo.vertex_groups]
        self.w = {n: np.zeros(len(self.p)) for n in g}
        for v in lo.data.vertices:
            for e in v.groups:
                self.w[g[e.group]][v.index] = e.weight
        self.rest = {b.name: np.linalg.inv(np.array(b.matrix_local)) for b in arm.data.bones}

    def some(self, names):
        """Only these parts."""
        o = object.__new__(Skin)
        on = np.isin(self.part, [i for i, n in enumerate(self.names) if n.startswith(names)])
        o.p, o.part, o.names, o.rest = self.p[on], self.part[on], self.names, self.rest
        o.w = {n: w[on] for n, w in self.w.items() if w[on].any()}
        return o

    def verts(self, P):
        out = np.zeros((len(self.p), 3))
        for n, w in self.w.items():
            i = np.nonzero(w)[0]
            if len(i):
                M = np.array(P[n]) @ self.rest[n]
                out[i] += (self.p[i] @ M[:3].T) * w[i, None]
        return out


HANGS = ('skirt', 'cope', 'sleeve', 'link', 'tongue')


def pin(Rg, sk, c, fr, floor=-.045, rounds=7):
    """No hem, chain or clapper under the floor: whatever would go through it is laid along the stones, by turning the bone that carries it.
    The turns are smoothed over the frames, so nothing jumps."""
    q = sk.some(('skirt', 'cope', 'sleeve', 'stole', 'clapper', 'tail'))
    bones = [b for b in Rg.order if Rg.t[b]['chain'] and b.startswith(HANGS) and b in q.w]
    W = np.stack([q.w[b] for b in bones], 1)
    who, share = W.argmax(1), W.max(1)
    held = share > .30
    kids = {b: [x for x in bones if Rg.t[x]['chain'] == Rg.t[b]['chain'] and x > b] for b in bones}
    last = {b: not any(Rg.t[x]['parent'] == b for x in Rg.order) for b in bones}
    N = len(fr) - 1
    for r in range(rounds):
        TH, AX = np.zeros((N + 1, len(bones))), np.zeros((N + 1, len(bones), 3))
        for f, P in enumerate(fr):
            v = q.verts(P)
            deep = held & (v[:, 2] < floor)
            ask = {}
            for k in np.unique(who[deep]):
                i = np.nonzero(deep & (who == k))[0]
                ask.setdefault(int(k), []).append((v[i], share[i]))
            for k, b in enumerate(bones):                                # a joint under the floor is the business of the bone above it
                for x in kids[b][:1]:
                    h = np.array(P[x].translation)
                    if h[2] < .04:
                        ask.setdefault(k, []).append((h[None] - (0, 0, .04 - floor), np.ones(1)))
            for k, got in ask.items():
                b = bones[k]
                pts, w = np.concatenate([g[0] for g in got]), np.concatenate([g[1] for g in got])
                h = np.array(P[b].translation)
                d = pts - h
                out = np.array(Rg.tail[b] - Vector((0, .25, 0)))[:2]
                u = d[:, :2].mean(0) + unit(out) * .30
                u = unit(u)
                a, z = d[:, :2] @ u, d[:, 2]
                L = np.maximum(np.hypot(a, z), .05)
                have = np.arctan2(z, a)
                want = np.arcsin(np.clip((floor + .015 - h[2]) / L, -1, .20))
                TH[f, k] = min(.5, float(np.max((want - have) / np.maximum(w, .55))))
                AX[f, k] = (u[1], -u[0], 0)                              # u x up: turns u upwards
        if TH.max() < .01:
            break
        TH = np.maximum(TH, 0)
        for k in range(len(bones)):
            on = np.nonzero(TH[:, k] > 0)[0]
            if not len(on):
                continue
            x = np.arange(N + 1)
            AX[:, k] = AX[on[np.abs(x[:, None] - on[None]).argmin(1)], k]
            t = TH[:, k]
            pad = 8
            y = np.concatenate([t[-pad - 1:-1], t, t[1:pad + 1]]) if c.loop else np.pad(t, pad, 'edge')
            y = np.max([np.roll(y, j) for j in (-2, -1, 0, 1, 2)], 0)
            g = np.exp(-(np.arange(-4, 5) / 1.7) ** 2 / 2)
            TH[:, k] = np.convolve(y, g / g.sum(), 'same')[pad:pad + N + 1]
        for f, P in enumerate(fr):
            for k, b in enumerate(bones):
                if TH[f, k] > .002:
                    o = Matrix.Translation(P[b].translation)
                    D = o @ Quaternion(Vector(AX[f, k]), float(TH[f, k])).to_matrix().to_4x4() @ o.inverted()
                    old = {x: P[x].copy() for x in [b, *kids[b]]}
                    P[b] = D @ P[b]
                    for x in kids[b]:                                   # what hangs below is carried along but keeps its own direction, so a hem bends and does not stand up
                        up = Rg.t[x]['parent']
                        T = (P[up] @ old[up].inverted() @ old[x]).translation
                        P[x] = Matrix.Translation(T) @ old[x].to_3x3().to_4x4()
    return r


def stretch(sk, lo, fr):
    """Longest pull of an edge of skin against the rest pose, in metres, and where it is (model units)."""
    e = edges(lo)
    e = e[np.isin(sk.part[e[:, 0]], [sk.names.index(n) for n in ('trunk', 'armL', 'armR')])]
    L0 = np.linalg.norm(sk.p[e[:, 0], :3] - sk.p[e[:, 1], :3], axis=1)
    best = (0, None)
    for P in fr[::3]:
        v = sk.verts(P)
        d = np.linalg.norm(v[e[:, 0]] - v[e[:, 1]], axis=1) - L0
        i = int(d.argmax())
        if d[i] > best[0]:
            best = (float(d[i]), np.round(sk.p[e[i, 0], :3] / C.UNIT, 2).tolist())
    return best


def report(sk, c, fr, lo=None):
    q = [sk.verts(P) for P in fr]
    z = np.array([v[:, 2].min() for v in q])
    k = int(z.argmin())
    line = f'{c.name}: lowest {z.min():.2f} ({sk.names[sk.part[int(q[k][:, 2].argmin())]]} at {k / (len(fr) - 1):.2f}), top {max(v[:, 2].max() for v in q):.1f}, arms short by {c.short:.2f}'
    under = {n: round(float(d), 2) for i, n in enumerate(sk.names) for d in [min(v[sk.part == i, 2].min() for v in q)] if d < -.1}
    line += f' | under -0.1: {under}'
    if lo:
        line += ' | skin pulled {:.2f} m at {}'.format(*stretch(sk, lo, fr))
    if c.name == 'attack2':
        v = q[round(.52 * (len(fr) - 1))]
        line += ' | at .52 ahead: ' + ', '.join(f'{n} {-v[sk.part == sk.names.index(n), 1].max():.1f}..{-v[sk.part == sk.names.index(n), 1].min():.1f}' for n in ('hammerL', 'hammerR', 'head', 'skirt', 'trunk', 'bell'))
    if c.name == 'death':
        v = q[-1]
        far = np.hypot(v[:, 0], v[:, 1]) * (np.abs(np.degrees(np.arctan2(v[:, 0], -v[:, 1]))) < 75)
        line += ' | reach in front ' + str({n: round(float(far[sk.part == i].max()), 1) for i, n in enumerate(sk.names) if far[sk.part == i].max() > 3.6})
        line += ' | tops ' + str(dict(sorted(((n, round(float(v[sk.part == i, 2].max()), 2)) for i, n in enumerate(sk.names)), key=lambda x: -x[1])[:16]))
        body = np.isin(sk.part, [sk.names.index(n) for n in ('trunk', 'bell', 'head', 'cope', 'skirt')])
        low = {n: round(float(v[sk.part == i, 2].min()), 2) for i, n in enumerate(sk.names)}
        line += f' | rests: top {v[:, 2].max():.2f}, middle of the body {np.round(v[body, :2].mean(0) * (1, -1), 2)}, lowest per part {low}'
    if c.gait:
        sp = c.stride / c.duration
        for n in ('legL', 'legR', 'hammerL', 'hammerR'):
            i = np.nonzero((sk.part == sk.names.index(n)) & (sk.p[:, 2] < .10))[0]
            a = np.array([x[i] for x in q])
            on = (a[1:, :, 2] < .05) & (a[:-1, :, 2] < .05)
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
    names, part = [m['name'] for m in json.loads(lo['mg_parts'])], get_attr(lo, 'mg_part')
    R.bind(lo, arm, rules=dict(skirt='hips', cope='chest', stoleL='chest', stoleR='chest'))
    dress(lo, part, names, u)
    gates(lo, part, names, u)
    ride(lo, part, names, u, [n for n in names if n in ('nails', 'weeds', 'candles', 'comb', 'bind') or n.startswith('choir')])
    for s, m in SIDES:
        HP[s] = co(lo)[part == names.index('hammer' + s)]
    HP['bell'] = co(lo)[part == names.index('bell')]
    ham = C.HAMMER * C.UNIT
    side = {s: dict(loc=ham * (m, 1, 1), along=(0, -1, 0), edge=(0, 0, -1)) for s, m in SIDES}
    R.sockets(arm, right=side['R'], left=side['L'], chest=C.on_bell(8, -.40, .03) * C.UNIT, head=(C.HEAD_AT + (0, .02, .16)) * C.UNIT)
    Rg = A.Rig(arm)
    for s, m in SIDES:
        d = Rg.dir['pray_' + s]
        AXES['pray_' + s], AXES['phand_' + s] = (-LEFT, d * m, UP * m), (LEFT, Rg.dir['phand_' + s] * m, -FWD * m)
        AXES['rib_' + s] = (-LEFT, Rg.dir['rib_' + s] * m, UP * m)
    Rg.axes.update(AXES)
    sk = Skin(arm, lo)
    want = [a for a in mg.util.args() if a.startswith('only=')]
    cl = [c for c in clips() if not want or c.name in want[0][5:].split(',')]
    for c in cl:
        fr = A.solve(Rg, c)
        if c.name != 'spawn':                                             # there he hangs in the water below the rim
            pin(Rg, sk, c, fr)
        report(sk, c, fr, lo)
        A.write(arm, c, fr)
        place_bell(Rg, c, fr)
    A.rest(arm)
    C.OUT.mkdir(parents=True, exist_ok=True)
    glb, js = (C.OUT / f'{C.ID}.glb', C.OUT / 'anim-events.json') if not want else (C.WORK / 'some.glb', C.WORK / 'some.json')
    X.character(arm, lo, glb, cl)
    n = mg.util.tri_count(lo)
    X.events(cl, js, C.ID, float(co(lo)[:, 2].max()), n)
    X.check(glb, cl, height=7.0, max_tris=60000, events_path=js)
    mg.log('bones', len(arm.data.bones), 'triangles', n, 'file', round(glb.stat().st_size / 1e6, 2), 'MB')


def place_bell(Rg, clip, fr):
    """A.write moves only the hips. The bell can fall out of him, so it gets a place of its own in every clip."""
    act = bpy.data.actions[clip.name]
    bag = act.layers[0].strips[0].channelbags[0]
    p = Rg.t['bell']['parent']
    v = np.array([(Rg.rest['bell'].inverted() @ Rg.rest[p] @ P[p].inverted() @ P['bell']).translation for P in fr])
    for i in range(3):
        fc = bag.fcurves.new('pose.bones["bell"].location', index=i)
        fc.keyframe_points.add(len(v))
        fc.keyframe_points.foreach_set('co', np.column_stack([np.arange(len(v)), v[:, i]]).astype(np.float32).ravel())
        fc.keyframe_points.foreach_set('interpolation', np.full(len(v), 1, np.int32))
        fc.update()


AXES = {}

PHASES = dict(idle=[0, .25, .46, .72], walk=[i / 8 for i in range(8)], run=[i / 8 for i in range(8)], attack1=[.12, .26, .40, .47, .494, .53, .564, .63, .78, .90], attack2=[.11, .22, .33, .44, .485, .511, .545, .66, .80, .90],
              attack3=[.13, .24, .43, .48, .514, .545, .60, .72, .86, .94], special1=[.10, .24, .30, .342, .38, .49, .539, .60, .69, .737, .78, .86], special2=[.10, .16, .22, .33, .45, .69, .82, .88], special3=[.08, .15, .26, .33, .352, .40, .465, .52, .60, .67, .78, .90],
              roar=[.15, .30, .43, .48, .5, .58, .70, .88], stun=[0, .2, .4, .6, .8], hit=[.1, .24, .5, .8], death=[.03, .10, .17, .27, .33, .48, .58, .64, .694, .735, .80, 1], spawn=[0, .10, .18, .27, .36, .50, .65, .80, .92, 1])


def poses(mod, cols=4):
    """Strips at the pitch of the game; arguments: clip names, yaw=.., cols=.., sink (spawn as the game lifts it), some (the file of `rig only=..`)."""
    args = mg.util.args()
    want = [a for a in args if a in PHASES] or list(PHASES)
    opt = dict(a.split('=') for a in args if '=' in a)
    yaw, cols = float(opt.get('yaw', 35)), int(opt.get('cols', cols))
    mod.on_cpu(5)
    ms, arm, _ = V._load(mod.WORK / 'some.glb' if 'some' in args else mod.OUT / f'{mod.ID}.glb')
    cells = [(c, f) for c in want for f in PHASES[c]]
    if 'at' in opt:
        cells = [(c, float(f)) for c in want for f in opt['at'].split(',')]
    p, view, w, h = math.radians(V.PITCH), 12.4, 400, 420
    rows = []
    for r in range(0, len(cells), cols):
        row = cells[r:r + cols]
        sc = V._scene(f'row{r}', w * cols, h)
        V._rig_lights(sc)
        V._ground(sc)
        for i, (c, f) in enumerate(row):
            V._pose(arm, c, f)
            x = (i - (cols - 1) / 2) * view * w / h
            s = V._snap(ms)
            if 'sink' in args and c == 'spawn':
                s = [(me, Matrix.Translation((0, 0, -7.3 * (1 - f) ** 2)) @ M) for me, M in s]
            V._put(sc, s, x, yaw)
            V._label(sc, f'{c} {f:g}', Vector((x - view * .44, 0, 3.1)) + Vector((0, math.sin(p), math.cos(p))) * view * .43 + Vector((0, -math.cos(p), math.sin(p))) * 20, view * .05, V.PITCH)
        V._camera(sc, (0, 0, 3.1), ortho=view, dist=22)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), mod.WORK / f'strip_{"_".join(want[:4])}{"" if yaw == 35 else f"_{yaw:g}"}.png')
