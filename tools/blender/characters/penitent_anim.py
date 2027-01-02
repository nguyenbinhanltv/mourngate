"""Clips of the Penitent, and the solver for a sword held in two hands.

A pose is a normal mg pose plus these channels:
  sw    (side, forward, up, az, el, roll): grip of the right hand in metres from the middle of the chest, then where the blade points.
        az 0 = ahead, + = to his left; el + = up, beyond 90 = over the head and behind; roll = where the cutting edge looks:
        0 to his left (right-to-left cut), -180 to his right, -90 down (overhead blow).
  grip  1 = left hand on the hilt, 0 = the left arm follows its own channels
  open  0 = left fist round a handle, 1 = open hand
"""
import json
import math
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from mg import animate as A
from mg.util import co, get_attr, log

FWD, UP, LEFT = A.FWD, A.UP, A.LEFT
CHEST = Vector((0, 0, 1.50))
GRIP = -.205                                        # left hand below the right one
SPECIAL = ('sw', 'grip', 'open')

# (windup, active, recover, cancelAt) from src/game/sim/tuning.ts
TIMING = dict(attack1=(.13, .05, .32, .5), attack2=(.13, .05, .32, .5), attack3=(.23, .067, .40, .5), core=(.23, .05, .40, .55),
              tactical=(.2, .2, .3, .3), guard=(.12, .06, .2, .2), ultimate=(.61, .09, .30, 1.0))


def strike(name, extra=()):
    """hit_start at windup / total, hit_end after the damage frames (at least 0.09 s, as the game draws the trail that long), cancel_window as in the table."""
    w, a, r, c = TIMING[name]
    T = w + a + r
    return [dict(type='hit_start', t=round(w / T, 4)), dict(type='hit_end', t=round((w + max(a, .09)) / T, 4)), dict(type='cancel_window', t=round((w + a + r * c) / T, 4), end=1.0)] + list(extra)


def mix(a, b, f):
    """Pose between a and b; channels may have different lengths (a sweep on one side only), missing ones count as 0."""
    out = {}
    for k in {**a, **b}:
        x, y = (np.atleast_1d(np.asarray(p.get(k, 0.0), float)) for p in (a, b))
        n = max(len(x), len(y))
        x, y = (np.concatenate([v, np.zeros(n - len(v))]) for v in (x, y))
        v = x * (1 - f) + y * f
        out[k] = tuple(float(q) for q in v) if n > 1 else float(v[0])
    return out


class Act(A.Clip):
    def __init__(self, name, seconds, keys, base=None, **kw):
        full = [(k[0], {**(base or {}), **k[1]}, k[2] if len(k) > 2 else kw.get('ease', 'smooth')) for k in keys]
        super().__init__(name, seconds, [(t, {b: v for b, v in p.items() if b not in SPECIAL}, e) for t, p, e in full], **kw)
        sk = [(t, {b: p[b] for b in SPECIAL if b in p}, e) for t, p, e in full]
        if self.loop and sk[-1][0] < 1:
            sk.append((1.0, sk[0][1], sk[0][2]))
        if not self.loop and sk[-1][0] < 1:
            sk.append((1.0, sk[-1][1], 'hold'))
        self.special = SimpleNamespace(keys=sk, loop=self.loop)


def frame_of(d, e):
    z = Vector(d).normalized()
    x = Vector(e)
    x = (x - z * x.dot(z)).normalized()
    return Matrix((x, z.cross(x), z)).transposed().to_4x4()


def blade(az, el, roll):
    a, e, r = (math.radians(v) for v in (az, el, roll))
    h = FWD * math.cos(a) + LEFT * math.sin(a)
    d = h * math.cos(e) + UP * math.sin(e)
    ta, te = LEFT * math.cos(a) - FWD * math.sin(a), UP * math.cos(e) - h * math.sin(e)
    return d, ta * math.cos(r) + te * math.sin(r)


class Arm:
    """One two-bone arm over a whole clip. Every frame offers a grid of elbow swivels and of rolls of the fist around the grip; the cheapest
    smooth path through all frames wins, so the wrist stays close to straight and the elbow never pops."""
    SWIVEL, L_ROLL, R_ROLL = np.radians(np.arange(-90, 91, 10)), np.radians(np.arange(-150, 151, 15)), np.radians(np.arange(-75, 76, 15))
    LIMIT, GIVE = 34, .75                               # degrees a wrist bends before the weapon gives way, and how much of the rest it gives

    def __init__(self, R, s, rep):
        self.R, self.s, self.m, self.rep = R, s, 1 if s == '_L' else -1, rep
        self.cl, self.up, self.fo, self.ha = (b + s for b in ('clavicle', 'upperarm', 'forearm', 'hand'))
        self.sock = R.sock['Socket_LeftHand' if s == '_L' else 'Socket_RightHand'][1]
        self.back = self.sock.inverted() @ R.rest[self.ha]                    # fist -> hand bone
        self.l1, self.l2 = ((R.tail[b] - R.head[b]).length for b in (self.up, self.fo))
        self.rolls = self.L_ROLL if s == '_L' else self.R_ROLL

    def shoulder(self, P, tgt, w):
        """The shoulder follows a far reach. Returns the head of the upper arm."""
        c0, sh = P[self.cl].translation.copy(), self.R.carry(P, self.up).translation
        k = min(max(((tgt - sh).length / (self.l1 + self.l2) - .74) / .26, 0), 1)
        ax, an = (sh - c0).rotation_difference(tgt - c0).to_axis_angle()
        P[self.cl] = Matrix.Translation(c0) @ Quaternion(ax, min(an, math.radians(30)) * k * w).to_matrix().to_4x4() @ Matrix.Translation(-c0) @ P[self.cl]
        return self.R.carry(P, self.up).translation

    def pole(self, P, axis):
        """Natural direction of the elbow: out, back and down."""
        chest = P['chest'].to_3x3() @ self.R.rest['chest'].to_3x3().inverted()
        p = chest @ Vector((.60 * self.m, .42, -.68))
        return (p - axis * p.dot(axis)).normalized()

    def costs(self, P, S, sh):
        """Cost of every (swivel, roll) for the fist frame S."""
        n = np.array
        chest = P['chest'].to_3x3() @ self.R.rest['chest'].to_3x3().inverted()
        side, mid = n(chest @ LEFT) * self.m, n(P['chest'].translation)
        o, th = n(sh), n(S.to_3x3() @ Vector((0, 0, 1)))
        out = np.empty((len(self.SWIVEL), len(self.rolls)))
        for j, r in enumerate(self.rolls):
            G = S @ Matrix.Rotation(r, 4, 'Z') @ self.back
            hd = n((G.to_3x3() @ Vector((0, 1, 0))).normalized())
            v = n(G.translation) - o
            D = np.linalg.norm(v)
            ax = v / D
            L = np.clip(D, abs(self.l1 - self.l2) + 1e-3, (self.l1 + self.l2) * .9995)
            c = (self.l1 ** 2 + L * L - self.l2 ** 2) / (2 * self.l1 * L)
            p0 = n(self.pole(P, Vector(ax)))
            q0 = np.cross(ax, p0)
            pole = np.cos(self.SWIVEL)[:, None] * p0 + np.sin(self.SWIVEL)[:, None] * q0
            el = o + (ax * c + pole * math.sqrt(max(0, 1 - c * c))) * self.l1
            f = o + ax * L - el
            f /= np.linalg.norm(f, axis=1)[:, None]
            bend = np.degrees(np.arccos(np.clip(f @ hd, -1, 1)))
            u = -pole + f * np.sum(pole * f, 1)[:, None]                       # towards the biceps: where the thumb points in a handshake
            t = th - f * (f @ th)[:, None]
            tw = np.degrees(np.arctan2(np.sum(np.cross(u, t) * f, 1), np.sum(u * t, 1)))
            out[:, j] = ((bend / 45) ** 2 + np.maximum(bend - 55, 0) ** 2 / 200 + np.maximum(np.abs(tw) - 70, 0) ** 2 / 500 + (D - L) ** 2 * 4000 + (self.SWIVEL / 1.1) ** 2 * .6
                         + np.maximum(.16 - (el - mid) @ side, 0) * 14 + np.maximum(el[:, 2] - max(o[2], G.translation.z) - .02, 0) * 8 + (math.degrees(r) / (60 if self.s == '_L' else 38)) ** 2 * (.12 if self.s == '_L' else .8))
        return out

    def path(self, C, loop):
        """Cheapest path through the grids (Viterbi); loops run three laps and keep the middle one."""
        n = len(C)
        a, r = np.meshgrid(self.SWIVEL, self.rolls, indexing='ij')
        a, r = np.degrees(a).ravel(), np.degrees(r).ravel()
        step = ((a[:, None] - a) / 22) ** 2 * .5 + ((r[:, None] - r) / 25) ** 2 * .5
        F = [c.ravel() for c in C] * (3 if loop else 1)
        tot, back = F[0], []
        for c in F[1:]:
            k = tot[:, None] + step
            i = k.argmin(0)
            back.append(i)
            tot = k[i, np.arange(len(tot))] + c
        i = int(tot.argmin())
        seq = [i]
        for b in reversed(back):
            i = int(b[i])
            seq.append(i)
        seq = np.array(seq[::-1])
        q = np.stack([a[seq], r[seq]], 1)
        for _ in range(3):
            q = np.concatenate([q[:1], (q[:-2] + 2 * q[1:-1] + q[2:]) / 4, q[-1:]])
        return np.radians(q[n:2 * n] if loop else q)

    def place(self, P, S, sw, r, w, old):
        R = self.R
        G = S @ Matrix.Rotation(r, 4, 'Z') @ self.back
        tgt = G.translation
        ax = (tgt - R.carry(P, self.up).translation).normalized()
        R.two_bone(P, self.up, self.fo, tgt, Quaternion(ax, sw) @ self.pole(P, ax))
        # the forearm takes more than half of the twist of the hand
        d = R.dir[self.fo]
        D = (P[self.fo].to_3x3() @ R.rest[self.fo].to_3x3().inverted()).inverted() @ (G.to_3x3() @ R.rest[self.ha].to_3x3().inverted())
        q = D.to_quaternion()
        tw = 2 * math.atan2(Vector((q.x, q.y, q.z)).dot(d), q.w)
        tw = (tw + math.pi) % (2 * math.pi) - math.pi
        T = P[self.fo].translation.copy()
        P[self.fo] = Matrix.Translation(T) @ (P[self.fo].to_3x3() @ R.rest[self.fo].to_3x3().inverted() @ Quaternion(d, tw * .6).to_matrix() @ R.rest[self.fo].to_3x3()).to_4x4()
        P[self.ha] = G.copy()
        miss = (R.carry(P, self.ha).translation - tgt).length
        for b in (self.up, self.fo, self.ha):
            e = old[b].to_quaternion().slerp(P[b].to_quaternion(), w)
            P[b] = Matrix.Translation(R.carry(P, b).translation) @ e.to_matrix().to_4x4()
        if w > .99:
            v = lambda b: (P[b].to_3x3() @ Vector((0, 1, 0))).normalized()
            self.rep.setdefault('miss' + self.s, []).append(miss)
            self.rep.setdefault('wrist' + self.s, []).append(math.degrees(v(self.fo).angle(v(self.ha))))
            self.rep.setdefault('twist' + self.s, []).append(abs(math.degrees(tw)))


    def ease(self, fr, S, q, old, k=None, loop=False):
        """Nobody breaks his wrist for the line of a blade: past LIMIT the weapon turns towards the line of the forearm. Places the arm in every frame."""
        turns = []
        for f, P in enumerate(fr):
            at, T, aim = S[f].translation.copy(), S[f], None
            for _ in range(6):
                self.place(P, T, q[f, 0], q[f, 1], 1.0, old[f])
                fo, ha = ((P[b].to_3x3() @ Vector((0, 1, 0))).normalized() for b in (self.fo, self.ha))
                b = math.degrees(fo.angle(ha))
                if aim is None:
                    aim = b if b < self.LIMIT else self.LIMIT + (b - self.LIMIT) * (1 - self.GIVE * (k[f] if k else 1.0))
                if b - aim < .5:
                    break
                T = Matrix.Translation(at) @ Quaternion(ha.cross(fo), math.radians(b - aim)).to_matrix().to_4x4() @ Matrix.Translation(-at) @ T
            turns.append((T.to_3x3() @ S[f].to_3x3().inverted()).to_quaternion().to_exponential_map())
        t = np.array(turns)
        for _ in range(2):                                               # a hand gives gradually
            e = np.concatenate([t[-2:-1], t, t[1:2]] if loop else [t[:1], t, t[-1:]])
            t = (e[:-2] + 2 * e[1:-1] + e[2:]) / 4
        for n in ('miss', 'wrist', 'twist'):
            self.rep.pop(n + self.s, None)
        for f, P in enumerate(fr):
            at = Matrix.Translation(S[f].translation)
            self.place(P, at @ Quaternion(Vector(t[f]).normalized() if t[f].any() else UP, float(np.linalg.norm(t[f]))).to_matrix().to_4x4() @ at.inverted() @ S[f], q[f, 0], q[f, 1], 1.0, old[f])

    def slide(self, fr, real, low, high, G, loop):
        """Where the second hand holds the handle in every frame, metres from the first: at `low`, and no further away than the arm reaches."""
        out = []
        for P, S, g in zip(fr, real, G):
            c0 = {b: P[b].copy() for b in (self.cl,)}
            for z in np.arange(low, high + .001, .01):
                P[self.cl] = c0[self.cl].copy()
                tgt = (S @ Matrix.Translation((0, 0, float(z))) @ self.back).translation
                if g < .5 or (tgt - self.shoulder(P, tgt, 1.0)).length < (self.l1 + self.l2) * .985:
                    break
            P[self.cl] = c0[self.cl]
            out.append(float(z))
        out = np.array(out)
        for _ in range(4):
            e = np.concatenate([out[-2:-1], out, out[1:2]] if loop else [out[:1], out, out[-1:]])
            out = np.maximum(out, (e[:-2] + 2 * e[1:-1] + e[2:]) / 4)        # it slides, it does not jump
        return out


def solve(R, clip, report=None):
    rep = {}
    keep, A._springs = A._springs, lambda *a: None
    try:
        fr = A.solve(R, clip)
    finally:
        A._springs = keep
    tk = {k: A._Track(clip.special, k, d) for k, d in (('sw', STANCE['sw']), ('grip', 0.0), ('open', 0.0))}
    N = len(fr) - 1
    old = [{b: M.copy() for b, M in P.items()} for P in fr]
    at = lambda k, f: tk[k](f / N)
    G = [min(max(float(at('grip', f)[0]), 0.0), 1.0) for f in range(N + 1)]
    right, left = Arm(R, '_R', rep), Arm(R, '_L', rep)
    # right hand: where the pose wants the weapon
    S, C = [], []
    for f, P in enumerate(fr):
        v = at('sw', f)
        o = P['chest'] @ (R.rest['chest'].inverted() @ CHEST)
        S.append(frame_of(*blade(*v[3:6])))
        S[-1].translation = o + LEFT * v[0] + FWD * v[1] + UP * v[2]
        C.append(right.costs(P, S[-1], right.shoulder(P, (S[-1] @ right.back).translation, 1.0)))
    q = right.path(C, clip.loop)
    right.ease(fr, S, q, old, loop=clip.loop)
    # left hand: on the hilt, wherever the right one really is
    real = [P['hand_R'] @ R.rest['hand_R'].inverted() @ right.sock for P in fr]
    if max(G) > .001:
        C, H = [], []
        at_ = left.slide(fr, real, GRIP, -.115, G, clip.loop)
        for f, P in enumerate(fr):
            H.append(real[f] @ Matrix.Translation((0, 0, at_[f])))
            C.append(left.costs(P, H[-1], left.shoulder(P, (H[-1] @ left.back).translation, G[f])) * max(G[f], .02))
        q = left.path(C, clip.loop)
        for f, P in enumerate(fr):
            if G[f] > .001:
                left.place(P, H[f], q[f, 0], q[f, 1], G[f], old[f])
    for f, P in enumerate(fr):
        fing(R, P, '_L', float(at('open', f)[0]))
        fing(R, P, '_R', 0.0)
        for s, lim in (('_L', 34), ('_R', 40)):
            pauldron(R, P, s, lim)
    A._springs(R, clip, fr)
    ripple(R, clip, fr)
    sway(R, clip, fr)
    if clip.loop:
        fr[N] = {b: M.copy() for b, M in fr[0].items()}
    if report is not None:
        zs = [round((M @ Vector((0, 0, 1.33))).z, 2) for M in real]
        hs = next((e['t'] for e in clip.events if e['type'] == 'hit_start'), None)
        if hs is not None:                                               # 1 = the flat faces the camera, mean over all directions he may look to
            w = [real[max(0, min(N, round(hs * N) + k))].to_3x3() @ Vector((0, 1, 0)) for k in (-1, 0, 1, 2)]
            rep['flat'] = [float(np.mean([abs(n.x * math.sin(q) * .673 + n.y * math.cos(q) * .673 + n.z * .74) for q in np.radians(range(0, 360, 15))])) for n in w]
        report[clip.name] = {k: [round(q, 2) for q in v] if k == 'flat' else round(max(v), 2 if 'miss' in k else 0) for k, v in rep.items()} | {'tip_z': (min(zs), max(zs)), 'tip_z_all': zs}
    return fr


def fing(R, P, s, op):
    b, h = 'fingers' + s, 'hand' + s
    d = R.dir[h]
    m = 1 if s == '_L' else -1
    n = Vector((-m * .7, 0, -.7))
    ax = n.cross(d).normalized()
    M = R.carry(P, b)
    r = R.rest[b].to_3x3()
    q = Quaternion(ax, math.radians(72) * op).to_matrix()
    P[b] = M @ (r.inverted() @ q @ r).to_4x4()


def pauldron(R, P, s, lim, share=.42):
    """That share of the swing of the upper arm, up to `lim` degrees: a rigid shell that never folds."""
    cl, up, b = 'clavicle' + s, 'upperarm' + s, 'pauldron' + s
    C = P[cl].to_3x3() @ R.rest[cl].to_3x3().inverted()
    d0, d1 = C @ R.dir[up], (P[up].to_3x3() @ Vector((0, 1, 0))).normalized()
    ax, an = d0.rotation_difference(d1).to_axis_angle()
    q = Quaternion(ax, min(an * share, math.radians(lim)))
    T = R.carry(P, b).translation
    P[b] = Matrix.Translation(T) @ (q.to_matrix() @ C @ R.rest[b].to_3x3()).to_4x4()


def ripple(R, clip, fr):
    """A wave that runs down streaming cloth, across its surface: the wind alone leaves a cloak stiff as a board."""
    amp, laps = RIPPLE.get(clip.name, (0, 0))
    chains = {}
    for b in R.order:
        c = R.t[b]['chain']
        if c and c.startswith(('cape', 'tabB')):
            chains.setdefault(c, []).append(b)
    N = len(fr) - 1
    for k, (c, bones) in enumerate(chains.items() if amp else ()):
        for f, P in enumerate(fr):
            for i, b in enumerate(bones):
                a = amp * (.55 + .45 * i) * math.sin(6.2832 * (laps * f / N - .27 * i) + k * .9)
                M = Quaternion(LEFT, math.radians(a)).to_matrix() @ P[b].to_3x3()
                P[b] = Matrix.Translation(R.carry(P, b).translation) @ M.to_4x4()


def sway(R, clip, fr):
    """The tabard hangs on the belt but is late: it follows the turn of the hips through a soft spring, trails to the side and swings past.
    Without this the panel turns with the pelvis like a board. In a run every step also sends a wave down the cloth."""
    N, sub = len(fr) - 1, 6
    psi = []
    for P in fr:
        F = P['hips'].to_3x3() @ R.rest['hips'].to_3x3().inverted() @ FWD
        psi.append(math.atan2(F.dot(LEFT), F.dot(FWD)))
    psi = np.unwrap(psi)
    th, v, late = psi[0], 0.0, np.zeros(N + 1)
    for lap in range(3 if clip.loop else 1):
        for f in range(1 if lap or not clip.loop else 0, N + 1):
            for k in range(sub):
                goal = psi[max(f - 1, 0)] + (psi[f] - psi[max(f - 1, 0)]) * (k + 1) / sub
                v += (SWAY[0] ** 2 * (goal - th) - 2 * SWAY[1] * SWAY[0] * v) / 30 / sub
                th += v / 30 / sub
            late[f] = th - psi[f]
    if clip.loop:
        late[0] = late[N]
    amp, laps, side = STEPS.get(clip.name, (0, 0, SWAY[2]))
    for c, sgn, k0 in (('tabF', 1, 1.0), ('tabB', -1, .7)):
        bones = [b for b in R.order if R.t[b]['chain'] == c]
        for f, P in enumerate(fr):
            H = P['hips'].to_3x3() @ R.rest['hips'].to_3x3().inverted()
            fwd = H @ FWD
            fwd.z = 0
            if fwd.length < .35:
                continue                                                # he lies on it
            fwd.normalize()
            for i, b in enumerate(bones):
                g = (.45, .85, 1.15)[min(i, 2)] * k0
                e = late[min(max(f - i, 0), N)] if not clip.loop else late[(f - i) % N]
                a = max(min(side * g * e, .75), -.75) * sgn
                q = Quaternion(fwd, a) @ Quaternion(UP, .45 * g * e)
                if amp:
                    q = Quaternion(LEFT, math.radians(amp * (.3 + .5 * i)) * math.sin(6.2832 * (laps * f / N - .17 * i))) @ q
                P[b] = Matrix.Translation(R.carry(P, b).translation) @ (q.to_matrix() @ P[b].to_3x3()).to_4x4()


SWAY = 15.0, .38, .95                                                     # rad/s of the spring, damping, metres of side swing per radian of delay (as an angle)
STEPS = dict(run=(15, 2, 1.7), walk=(5, 2, 1.4))                          # degrees of the wave, waves per loop, side swing

RIPPLE = dict(run=(11, 2), evade=(15, 1.5), walk=(3, 2))                  # degrees, waves per clip


# --- cloth ------------------------------------------------------------------------------------------------------------
def drape(R, P, o, d, L, r, tail):
    """Replaces the capsule test of mg for the wide panels: a tabard lies over the leg that reaches furthest, a cloak lies on the back and
    over the heels instead of sliding round the body. Angles are measured at the head of the bone, from straight down towards the outside."""
    H = P['hips'].to_3x3() @ R.rest['hips'].to_3x3().inverted()
    F = H @ FWD + H @ UP
    F.z = 0
    if F.length < .2:
        return d
    G = F.normalized() * (-1 if tail.y > 0 else 1)
    end = lambda b: P[b] @ (R.rest[b].inverted() @ R.tail[b])
    pts = []
    for s, m in (('_L', 1), ('_R', -1)):
        if abs(tail.x) > .09 and tail.x * m < 0:                       # each half of the cloak minds its own leg
            continue
        h, k, a, t = P['thigh' + s].translation, P['shin' + s].translation, end('shin' + s), end('foot' + s)
        pts += [(h.lerp(k, f), 1.0) for f in (.3, .55, .8, 1)] + [(k.lerp(a, f), .8) for f in (.25, .5, .75, 1)] + [(t, .55)]
    if tail.y > 0 and tail.z > .3:
        pts += [(P[b].translation, 1.05) for b in ('hips', 'spine', 'chest')]
    ang = lambda v: math.atan2(v.dot(G), -v.z)
    th, need = ang(d), -9.0
    for q, k in pts:
        v = q - o
        v = G * v.dot(G) + UP * v.z
        n = v.length
        if r * k * 1.05 < n < L + r * .7:
            need = max(need, ang(v) + math.asin(min(1, r * k / n)))
    need = min(need, 1.75)
    if th < need:
        side = d - G * d.dot(G) - UP * d.z
        flat = math.sqrt(max(1e-6, 1 - side.length_squared))
        d = side + (G * math.sin(need) - UP * math.cos(need)) * flat
    return d.normalized()


A._collide = drape

CLOTH = dict(stiffness=62, damping=8.5, gravity=.62, inertia=.5)


def springs(cape=None, tab=None, spread=.0, **kw):
    """Spring table of a clip: `cape` and `tab` override the defaults, spread fans the four cloak chains out."""
    c = {**CLOTH, 'collide': .15, 'floor': .06, **(cape or {})}
    t = {**dict(stiffness=95, damping=12, gravity=.3, inertia=.35, collide=.122, floor=.05), **(tab or {})}
    w = c.pop('wind', (0, 0, 0))
    out = {'*': CLOTH}
    for n, k in (('capeLo', 1), ('capeLi', .25), ('capeRi', -.25), ('capeRo', -1)):
        out[n] = {**c, 'wind': (w[0] + spread * k, w[1], w[2])}
    return {**out, 'tab': t, 'bells': dict(stiffness=120, damping=5, gravity=.7, inertia=.9), 'fchain': dict(stiffness=80, damping=5, gravity=.94, inertia=.8, floor=.04), **kw}


# --- poses -----------------------------------------------------------------------------------------------------------
# ready: the sword hangs low in front of the right foot, the heavy shoulder leads, the pale chest stays open
STANCE = dict(hips=(3, -15, 0), hips_pos=(-.015, -.01, -.065), spine=(4, -3, 0), chest=(6, -8, -1), neck=(2, 8, 0), head=(-1, 20, 0), foot_L=(.035, .18, 0, 0, 12), foot_R=(-.065, -.16, 0, 0, 38),
              sw=(-.3, .125, -.51, -54, -22, -58), grip=0.0, open=0.0, upperarm_L=(6, 0, -25), forearm_L=(36, 25, 0), hand_L=(0, 50, 0))      # the empty hand shows its back: from the front one looks into the hollow of the fist
FIGHT = {**STANCE, 'sw': (-.12, .40, -.36, -30, -33, -60), 'grip': 1.0, 'open': 0.0}      # both hands on the hilt
SPR = springs()
FAST = springs(cape=dict(stiffness=80, damping=8, gravity=.42, inertia=.95))
SW, SG = 'Socket_RightHand', 'Socket_Ground'


def cue(t, id, sock=SW):
    return dict(type='sfx_cue', t=t, id=id, socket=sock)


def vfx(t, id, sock=SG):
    return dict(type='vfx_spawn', t=t, id=id, socket=sock)


def step(t):
    return dict(type='footstep', t=t, socket=SG)


def moves():
    c = [Act('idle', 3.2, [(0, {}), (.28, dict(hips_pos=(-.028, -.012, -.075), hips=(3, -14, 1.5), chest=(7, -9, -2), head=(1, 28, -2), sw=(-.305, .13, -.52, -57, -23, -58))),
                           (.55, dict(hips_pos=(-.03, -.01, -.082), hips=(4, -13, 2), spine=(5, -4, -1), chest=(8, -10, -2), head=(2, 24, -2), sw=(-.31, .125, -.525, -60, -24, -58), upperarm_L=(8, 0, -23), forearm_L=(40, 0, 0))),
                           (.8, dict(hips_pos=(-.018, -.01, -.07), head=(-3, 4, 1), chest=(5, -6, 0), sw=(-.3, .125, -.51, -55, -21, -58)))], base=STANCE, loop=True, breathe=(1.8, 2), noise=.35, overlap=.10,
             springs=springs(cape=dict(flutter=.05), tab=dict(flutter=.03)))]
    # walk: heavy and level, shoulders against hips, the sword swings a little behind the step
    w = dict(foot_L=(0, 0, 0, 0, 7), foot_R=(0, 0, 0, 0, 11), hips=(6, 0, 0), spine=(5, 0, 0), chest=(6, 0, 0), neck=(0, 0, 0), head=(-8, 0, 0))
    c.append(Act('walk', 32 / 30, [(0, dict(hips=(6, -9, -2), spine=(5, 3, 0), chest=(6, 10, 2), head=(-8, -3, 0), hips_pos=(-.010, 0, -.068), sw=(-.305, .18, -.44, -39, -19, -58), upperarm_L=(-20, 0, -27), forearm_L=(26, 0, 0))),
                                   (.1, dict(hips=(7, -6, 1), spine=(5, 2, 0), chest=(7, 8, 0), hips_pos=(.012, 0, -.088), sw=(-.305, .18, -.45, -40, -21, -58), upperarm_L=(-18, 0, -27), forearm_L=(26, 0, 0))),
                                   (.33, dict(hips=(5, 2, 3), chest=(5, -1, -2), hips_pos=(.026, 0, -.034), sw=(-.31, .13, -.45, -47, -20, -58), upperarm_L=(4, 0, -26), forearm_L=(32, 0, 0))),
                                   (.5, dict(hips=(6, 9, 2), spine=(5, -3, 0), chest=(6, -13, -2), head=(-8, 5, 0), hips_pos=(.010, 0, -.068), sw=(-.325, .08, -.46, -53, -23, -58), upperarm_L=(24, 0, -27), forearm_L=(42, 0, 0))),
                                   (.6, dict(hips=(7, 6, -1), spine=(5, -2, 0), chest=(7, -11, 0), hips_pos=(-.012, 0, -.088), sw=(-.325, .08, -.47, -53, -24, -58), upperarm_L=(23, 0, -27), forearm_L=(43, 0, 0))),
                                   (.83, dict(hips=(5, -2, -3), chest=(5, 1, 2), hips_pos=(-.026, 0, -.034), sw=(-.315, .14, -.45, -46, -20, -58), upperarm_L=(2, 0, -26), forearm_L=(32, 0, 0)))],
                 base={**STANCE, **w}, loop=True, gait=dict(stride=1.6, lift=.10, duty=.60, width=1.15, heel=38, toe=18), overlap=.05,
                 springs=springs(cape=dict(gravity=.55, flutter=.05), tab=dict(wind=(0, .22, 0), gravity=.4), spread=.05)))
    # run: leaning into it, blade trailing low and out to the right in an arm that hangs from the shoulder and swings against the left one; lowest in mid-stance, highest between the steps.
    # Straight behind him the cloak hid the blade in half of all directions, and the arm did not move. The blade comes a little after the hand, as a weight does
    rb = dict(hips=(20, 0, 0), spine=(10, 0, 0), chest=(10, 0, 0), neck=(-7, 0, 0), head=(-22, 0, 0), foot_L=(0, 0, 0, 0, 2), foot_R=(0, 0, 0, 0, 4), grip=0.0, forearm_L=(80, 0, 0), upperarm_L=(5, 0, -26), open=.2)
    lA, lB = dict(hips=(19, -14, -2), spine=(10, 5, 0), chest=(10, 18, 3), upperarm_L=(-48, 0, -18), forearm_L=(66, 0, 0)), dict(hips=(19, 14, 2), spine=(10, -5, 0), chest=(10, -20, -3), upperarm_L=(50, 0, -22), forearm_L=(92, 0, 0))
    c.append(Act('run', 16 / 30, [(0, {**lA, 'hips_pos': (-.008, .03, -.085), 'sw': (-.344, .036, -.626, -146, -25, -19)}),
                                  (.13, dict(hips=(23, -8, 3), spine=(11, 3, 0), chest=(11, 10, 0), hips_pos=(.014, .035, -.135), upperarm_L=(-34, 0, -20), forearm_L=(74, 0, 0), sw=(-.335, .008, -.640, -145, -26, -19))),
                                  (.38, dict(hips=(17, 8, 1), spine=(9, -3, 0), chest=(9, -12, -2), hips_pos=(.006, .05, -.035), upperarm_L=(34, 0, -23), forearm_L=(90, 0, 0), sw=(-.338, -.290, -.538, -149, -19, -19))),
                                  (.5, {**lB, 'hips_pos': (.008, .03, -.085), 'sw': (-.334, -.350, -.498, -151, -15, -19)}),
                                  (.63, dict(hips=(23, 8, -3), spine=(11, -3, 0), chest=(11, -12, 0), hips_pos=(-.014, .035, -.135), upperarm_L=(38, 0, -21), forearm_L=(88, 0, 0), sw=(-.345, -.290, -.545, -151, -14, -19))),
                                  (.88, dict(hips=(17, -8, -1), spine=(9, 3, 0), chest=(9, 10, 2), hips_pos=(-.006, .05, -.035), upperarm_L=(-32, 0, -20), forearm_L=(70, 0, 0), sw=(-.345, -.053, -.600, -148, -21, -19)))],
                 base={**STANCE, **rb}, loop=True, gait=dict(stride=3.5, lift=.26, duty=.30, width=.72, heel=62, toe=10), overlap=.03,
                 springs=springs(cape=dict(stiffness=78, damping=9, gravity=.24, inertia=.35, flutter=.20, collide=.12, floor=.12), spread=.42,
                                 tab=dict(stiffness=90, damping=10, gravity=.12, inertia=.2, floor=.12, wind=(0, .85, 0)))))
    return c


def combo():
    c = []
    wind1 = dict(hips=(15, -38, -7), hips_pos=(-.06, -.07, -.25), spine=(9, -17, -10), chest=(7, -32, -8), neck=(-4, 22, 0), head=(-16, 50, 0), foot_L=(.03, .18, .07, 12, 8), foot_R=(-.06, -.22, 0, 0, 44), sw=(-.34, .03, -.07, -150, 28, 0))
    end1 = dict(hips=(16, 30, 0), hips_pos=(.05, .19, -.23), spine=(10, 13, 4), chest=(13, 34, 9), neck=(-2, -14, 0), head=(-10, -36, 0), foot_L=(.05, .50, 0, 0, 16), foot_R=(-.05, -.25, 0, -36, 40), sw=(.29, .28, -.31, 120, -12, 0))
    c.append(Act('attack1', .5, [(0, {**mix(STANCE, wind1, .4), 'sw': (-.35, .13, -.27, -86, -4, -40), 'grip': .5}), (.13, wind1, 'out'), (.20, {**wind1, 'hips': (21, -37, -10), 'hips_pos': (-.05, .0, -.28), 'chest': (10, -37, -9), 'sw': (-.35, -.01, -.04, -158, 31, 0)}, 'linear'),
                                 (.26, dict(hips=(22, -4, 0), hips_pos=(.0, .11, -.27), spine=(12, 0, 0), chest=(13, -2, 0), head=(-20, 6, 0), foot_L=(.04, .48, .02, 14, 10), foot_R=(-.05, -.22, 0, -16, 40), sw=(-.17, .47, -.18, -62, 7, 0)), 'in'),
                                 (.36, dict(hips=(19, 18, 0), hips_pos=(.03, .18, -.25), spine=(11, 8, 2), chest=(13, 18, 5), head=(-15, -22, 0), foot_L=(.05, .50, 0, 0, 14), foot_R=(-.05, -.23, 0, -30, 40), sw=(.15, .49, -.26, 50, -4, 0)), 'linear'),
                                 (.47, end1, 'out'), (.64, {**end1, 'chest': (13, 35, 9), 'sw': (.30, .25, -.34, 129, -17, 0)}, 'out'),
                                 (.83, {**mix(end1, STANCE, .55), 'sw': (-.06, .42, -.30, 18, -14, -30), 'grip': .8}, 'inout'), (1, STANCE, 'out')],
                 base=FIGHT, overlap=.012, springs=FAST, events=strike('attack1', [cue(.14, 'hero.swing1'), step(.32), vfx(.26, 'penance', SW)])))
    wind2 = dict(hips=(3, 36, 0), hips_pos=(.06, .0, -.14), spine=(3, 17, 3), chest=(0, 34, 8), neck=(0, -20, 0), head=(0, -46, 0), foot_L=(.05, .24, 0, 0, 30), foot_R=(-.04, .0, .07, 12, 10), sw=(.17, .25, -.02, 152, 40, -180))
    end2 = dict(hips=(13, -30, 0), hips_pos=(-.04, .16, -.19), spine=(9, -14, -4), chest=(11, -34, -9), neck=(-2, 16, 0), head=(-10, 40, 0), foot_L=(.06, -.19, 0, -34, 36), foot_R=(-.05, .44, 0, 0, 14), sw=(-.40, .16, -.30, -126, -12, -138))
    c.append(Act('attack2', .5, [(0, {**mix(end1, wind2, .5), 'sw': (.26, .25, -.16, 136, 14, -120)}), (.13, wind2, 'out'), (.20, {**wind2, 'chest': (-2, 39, 9), 'sw': (.16, .22, .01, 158, 43, -180)}, 'linear'),
                                 (.26, dict(hips=(8, 6, 0), hips_pos=(.01, .06, -.15), spine=(6, 0, 0), chest=(8, 4, 0), head=(-4, -8, 0), foot_L=(.06, -.08, 0, -14, 34), foot_R=(-.04, .40, .02, 14, 10), sw=(.10, .47, -.16, 60, 9, -168)), 'in'),
                                 (.36, dict(hips=(12, -18, 0), hips_pos=(-.02, .14, -.18), spine=(8, -8, -2), chest=(11, -20, -5), head=(-8, 24, 0), foot_L=(.06, -.17, 0, -28, 36), foot_R=(-.05, .44, 0, 0, 12), sw=(-.20, .47, -.25, -52, -4, -150)), 'linear'),
                                 (.47, end2, 'out'), (.66, {**end2, 'chest': (12, -38, -9), 'sw': (-.41, .12, -.33, -134, -16, -136)}, 'out'),
                                 (.84, {**mix(end2, STANCE, .6), 'sw': (-.36, .17, -.42, -78, -30, -95), 'grip': .4}, 'inout'), (1, STANCE, 'out')],
                 base=FIGHT, overlap=.012, springs=FAST, events=strike('attack2', [cue(.14, 'hero.swing2'), step(.32), vfx(.26, 'penance', SW)])))
    # finisher: gathered low, swung up over the right shoulder, thrown through to the left hip with a long step
    gather = dict(hips=(9, -28, 0), hips_pos=(-.05, -.09, -.21), spine=(8, -11, 0), chest=(9, -26, 0), head=(-6, 40, 0), foot_L=(.03, .12, 0, 0, 8), foot_R=(-.07, -.22, 0, 0, 44), sw=(-.40, .02, -.30, -146, -2, -40))
    high = dict(hips=(-7, -32, 0), hips_pos=(-.04, -.07, .01), spine=(-9, -15, -4), chest=(-15, -28, -9), neck=(4, 18, 0), head=(4, 46, 0), foot_L=(.03, .24, .18, 18, 6), foot_R=(-.06, -.20, 0, -20, 44), sw=(-.17, .13, .34, -168, 42, -30))
    deep = dict(hips=(24, 28, 0), hips_pos=(.05, .26, -.36), spine=(16, 12, 6), chest=(18, 28, 10), neck=(-6, -10, 0), head=(-26, -30, 0), foot_L=(.06, .70, 0, 0, 14), foot_R=(-.05, -.36, 0, -54, 36), sw=(.29, .36, -.44, 96, -20, 20))
    c.append(Act('attack3', .7, [(0, {**mix(STANCE, gather, .6), 'sw': (-.40, .10, -.32, -118, -14, -50), 'grip': .5}), (.09, gather, 'out'), (.21, high, 'inout'), (.27, {**high, 'chest': (-19, -33, -10), 'sw': (-.18, .10, .39, -176, 47, -30)}, 'linear'),
                                 (.33, dict(hips=(6, -4, 0), hips_pos=(.0, .13, -.19), spine=(4, 0, 0), chest=(6, -2, 0), head=(-8, 6, 0), foot_L=(.05, .62, .05, 16, 8), foot_R=(-.05, -.28, 0, -34, 40), sw=(-.13, .53, -.06, -50, 3, -26)), 'in'),
                                 (.42, dict(hips=(19, 17, 0), hips_pos=(.04, .24, -.33), spine=(12, 8, 3), chest=(14, 17, 6), head=(-18, -16, 0), foot_L=(.06, .70, 0, 0, 12), foot_R=(-.05, -.35, 0, -48, 38), sw=(.15, .54, -.30, 44, -18, -18)), 'linear'),
                                 (.52, deep, 'out'), (.70, {**deep, 'hips_pos': (.05, .24, -.385), 'chest': (20, 31, 11), 'sw': (.30, .33, -.46, 107, -24, 20)}, 'out'),
                                 (.86, {**mix(deep, STANCE, .55), 'sw': (-.06, .42, -.34, 14, -22, -30), 'grip': .8}, 'inout'), (1, STANCE, 'out')],
                 base=FIGHT, overlap=.015, springs=FAST, events=strike('attack3', [cue(.2, 'hero.swing3'), step(.37), vfx(.33, 'penance', SW)])))
    return c


FLAT, OVER = -42, 20                                          # an overhead cut lies aslant: seen from above, a blade with its edge straight down is a line


def skills():
    c = []
    over = dict(hips=(-9, -4, 0), hips_pos=(0, -.10, .015), spine=(-11, 0, 0), chest=(-19, 0, 0), neck=(6, 0, 0), head=(10, 2, 0), foot_L=(.02, .28, .22, 20, 4), foot_R=(-.05, -.20, 0, -24, 34), sw=(-.02, .16, .42, 0, 128, OVER))
    slam = dict(hips=(30, -2, 0), hips_pos=(0, .22, -.42), spine=(22, 0, 0), chest=(22, 0, 0), neck=(-10, 0, 0), head=(-34, 2, 0), foot_L=(.05, .64, 0, 0, 10), foot_R=(-.06, -.42, 0, -56, 26), sw=(-.03, .47, -.38, 0, -23, FLAT))
    c.append(Act('core', .68, [(0, {**mix(STANCE, over, .3), 'sw': (-.14, .36, -.12, -16, 26, FLAT), 'grip': .7}), (.17, over, 'inout'), (.27, {**over, 'chest': (-23, 0, 0), 'hips_pos': (0, -.11, .025), 'sw': (-.02, .13, .45, 0, 138, OVER)}, 'linear'),
                               (.338, {**mix(over, slam, .72), 'foot_L': (.05, .62, .02, 8, 8), 'sw': (-.03, .57, -.16, 0, 4, FLAT)}, 'in'), (.40, slam, 'out'),
                               (.45, {**slam, 'hips_pos': (0, .21, -.39), 'chest': (17, 0, 0), 'sw': (-.03, .47, -.40, 0, -21, FLAT)}, 'out'), (.66, {**slam, 'hips_pos': (0, .22, -.43), 'sw': (-.03, .46, -.43, 0, -24, FLAT)}, 'inout'),
                               (.84, {**mix(slam, STANCE, .55), 'sw': (-.18, .38, -.42, -16, -24, -50), 'grip': .7}, 'inout'), (1, STANCE, 'out')],
                 base=FIGHT, overlap=.01, springs=FAST, events=strike('core', [cue(.02, 'skill.cindercleave.cast'), cue(.345, 'skill.cindercleave.impact'), step(.35), vfx(.345, 'cindercleave')])))
    # chains: the left hand gathers at the hip, is thrown out flat, closes and hauls up
    coil = dict(hips=(4, 24, 0), hips_pos=(.02, -.10, -.16), spine=(2, 14, 0), chest=(2, 30, 6), neck=(0, -10, 0), head=(0, -42, 0), foot_L=(.03, .14, 0, 0, 14), foot_R=(-.05, -.18, 0, 0, 38), open=0.0, reach_L=(.30, -.16, 1.02), reach_w_L=1.0, sw=(-.38, .10, -.42, -96, -28, -60))
    throw = dict(hips=(15, -26, 0), hips_pos=(0, .17, -.20), spine=(9, -13, 0), chest=(10, -30, -5), neck=(-2, 14, 0), head=(-12, 46, 0), foot_L=(.04, .50, 0, 0, 6), foot_R=(-.05, -.26, 0, -34, 40), open=1.0, hand_L=(-52, 0, 0), reach_L=(.02, 1.12, 1.26), reach_w_L=1.0, sw=(-.42, -.06, -.36, -146, -14, -40))
    haul = dict(hips=(-5, -6, 0), hips_pos=(.0, -.07, -.15), spine=(-6, -4, 0), chest=(-12, -10, 8), neck=(0, 4, 0), head=(2, 12, -6), foot_L=(.04, .48, 0, 12, 6), foot_R=(-.05, -.26, 0, 0, 40), open=0.0, hand_L=(12, 0, 0), reach_L=(.20, .50, 1.86), reach_w_L=1.0, sw=(-.42, .04, -.40, -118, -26, -50))
    c.append(Act('tactical', .7, [(0, {**mix(STANCE, coil, .5), 'reach_L': (.36, .05, 1.0), 'reach_w_L': .5}), (.13, coil, 'out'), (.19, {**coil, 'chest': (1, 34, 7)}, 'linear'), (.286, throw, 'in'), (.35, {**throw, 'hips_pos': (0, .19, -.215), 'reach_L': (.02, 1.16, 1.27)}, 'out'),
                                  (.42, {**throw, 'open': .3, 'hand_L': (-10, 0, 0), 'reach_L': (.03, 1.10, 1.24)}, 'inout'), (.54, haul, 'in'), (.68, {**haul, 'hips_pos': (0, -.08, -.17), 'reach_L': (.21, .46, 1.88)}, 'out'), (1, {**STANCE, 'reach_L': (.38, .16, .98)}, 'inout')],
                 base=STANCE, overlap=.012, springs=FAST, events=strike('tactical', [cue(.05, 'skill.gallowschains.cast', 'Socket_LeftHand'), cue(.29, 'skill.gallowschains.impact', SG), step(.28), vfx(.286, 'gallowschains')])))
    lift = dict(hips=(-2, -8, 0), hips_pos=(0, -.02, -.02), spine=(-4, -2, 0), chest=(-8, -8, -4), head=(-4, 14, 0), foot_L=(.05, .14, 0, 0, 14), foot_R=(-.07, -.12, 0, 0, 34), sw=(-.305, .25, .02, -30, -58, 0), reach_L=(.22, .40, 1.40), reach_w_L=1.0, open=0.0)
    plant = dict(hips=(5, -12, 0), hips_pos=(0, .02, -.15), spine=(0, -4, 0), chest=(-4, -12, -4), neck=(0, 8, 0), head=(4, 18, 0), foot_L=(.10, .20, 0, 0, 20), foot_R=(-.13, -.17, 0, 0, 40), sw=(-.345, .23, -.3, -30, -47, 0), reach_L=(.03, .27, 1.26), reach_w_L=1.0, open=0.0)
    c.append(Act('guard', .38, [(0, {**mix(STANCE, lift, .55), 'sw': (-.325, .29, -.12, -46, -62, -20), 'reach_L': (.30, .32, 1.2), 'reach_w_L': .7}), (.17, lift, 'out'), (.316, plant, 'in'), (.42, {**plant, 'hips_pos': (0, .02, -.175), 'sw': (-.345, .23, -.275, -30, -47, 0)}, 'out'),
                                (.74, plant, 'inout'), (1, {**mix(plant, STANCE, .7), 'sw': (-.315, .21, -.32, -50, -50, -40), 'reach_L': (.22, .26, 1.12), 'reach_w_L': .4}, 'inout')],
                 base=STANCE, overlap=.01, springs=SPR, events=strike('guard', [cue(.0, 'skill.reliquaryward.cast', 'Socket_Chest'), cue(.316, 'skill.reliquaryward.impact', SG), vfx(.316, 'reliquaryward')])))
    # requiem: the body of the leap only. The game lifts him by 1.6 m between .117 and .61 and carries him to the aim (docs/blender-export-spec.md)
    sink = dict(hips=(24, -12, 0), hips_pos=(0, -.06, -.36), spine=(15, -4, 0), chest=(13, -12, 0), neck=(-6, 6, 0), head=(-26, 12, 0), foot_L=(.04, .17, 0, 0, 10), foot_R=(-.06, -.17, 0, -8, 30), sw=(-.20, .30, -.36, -34, -18, -50), grip=.8)
    off = dict(hips=(4, -8, 0), hips_pos=(0, .02, .015), spine=(-5, -2, 0), chest=(-12, -8, 0), neck=(2, 4, 0), head=(-8, 6, 0), foot_L=(.03, .08, .055, -46, 8), foot_R=(-.05, -.12, .05, -50, 18), sw=(-.08, .30, .22, -10, 84, OVER))
    rise = dict(hips=(8, -4, 0), hips_pos=(0, .0, .0), spine=(-10, 0, 0), chest=(-18, 0, 0), neck=(4, 0, 0), head=(-4, 2, 0), foot_L=(.03, .10, .10, -56, 6), foot_R=(-.05, -.26, .12, -64, 14), sw=(-.02, .18, .42, 0, 122, OVER))
    top = dict(hips=(22, -2, 0), hips_pos=(0, -.02, -.03), spine=(-9, 0, 0), chest=(-20, 0, 0), neck=(2, 0, 0), head=(-14, 2, 0), foot_L=(.05, .30, .50, -22, 6), foot_R=(-.06, -.16, .40, -58, 14), sw=(-.02, .13, .46, 0, 138, OVER))
    land = dict(hips=(36, -2, 0), hips_pos=(0, .07, -.53), spine=(22, 0, 0), chest=(20, 0, 0), neck=(-10, 0, 0), head=(-38, 2, 0), foot_L=(.10, .38, 0, 0, 14), foot_R=(-.12, -.30, 0, -42, 30), sw=(-.03, .47, -.30, 14, -21, FLAT))
    c.append(Act('ultimate', 1.0, [(0, {**STANCE, 'grip': .2}), (.066, sink, 'out'), (.117, off, 'in'), (.19, rise, 'smooth'), (.28, top, 'smooth'), (.42, {**top, 'hips_pos': (0, -.02, -.045), 'chest': (-22, 0, 0), 'foot_L': (.05, .31, .53, -18, 6), 'sw': (-.02, .12, .47, 0, 142, OVER)}, 'inout'),
                                   (.53, {**top, 'chest': (-24, 0, 0), 'sw': (-.02, .11, .48, 0, 145, OVER)}, 'inout'), (.575, {**mix(top, land, .5), 'foot_L': (.09, .40, .16, 6, 12), 'foot_R': (-.10, -.24, .14, -40, 26), 'sw': (-.03, .50, .16, 14, 44, FLAT / 2)}, 'in'), (.61, land, 'linear'),
                                   (.65, {**land, 'hips_pos': (0, .07, -.545), 'chest': (23, 0, 0)}, 'out'), (.70, {**land, 'hips_pos': (0, .07, -.52)}, 'inout'), (.85, {**mix(land, STANCE, .55), 'sw': (-.18, .40, -.42, -16, -28, -50), 'grip': .7}, 'inout'), (1, STANCE, 'out')],
                 base=FIGHT, overlap=.01, springs=springs(cape=dict(stiffness=80, damping=9, gravity=.30, inertia=.95), spread=.15),
                 events=strike('ultimate', [cue(.02, 'skill.requiem.cast', 'Socket_Chest'), step(.117), cue(.61, 'skill.requiem.impact', SG), vfx(.61, 'requiem'), step(.61)])))
    return c


def body():
    c = []
    dash = dict(hips=(40, -30, 0), hips_pos=(0, .10, -.44), spine=(14, -14, 0), chest=(10, -24, -8), neck=(-14, 14, 0), head=(-26, 34, 0), foot_L=(.06, .62, 0, 0, 0), foot_R=(-.05, -.66, .05, -62, 12), clavicle_L=(10, 0, 12), upperarm_L=(48, 0, -6, 30), forearm_L=(96, 0, 0), open=0.0, sw=(-.34, -.20, -.26, -168, 4, -30))
    c.append(Act('evade', .35, [(0, {**mix(STANCE, dash, .5), 'sw': (-.35, .08, -.38, -112, -12, -45)}), (.2, dash, 'out'), (.55, {**dash, 'hips_pos': (0, .14, -.47), 'foot_L': (.06, .56, .03, 6, 0), 'foot_R': (-.05, -.60, .10, -66, 10)}, 'smooth'),
                                (.8, {**dash, 'hips': (28, -18, 0), 'hips_pos': (0, .05, -.33), 'foot_L': (.05, .42, 0, 0, 4), 'foot_R': (-.05, -.38, .03, -48, 14)}, 'inout'), (1, {**mix(dash, STANCE, .7), 'sw': (-.36, .06, -.42, -118, -14, -45)}, 'out')],
                 base=STANCE, overlap=.01, springs=springs(cape=dict(stiffness=170, damping=13, gravity=.30, inertia=.12, wind=(0, -2.3, 0), flutter=.2, floor=.12), spread=.35, tab=dict(stiffness=120, damping=12, gravity=.30, inertia=.1, wind=(0, -.7, 0), floor=.08), fchain=dict(stiffness=90, damping=7, gravity=.4, wind=(0, -1.6, 0))),
                 events=[cue(.0, 'hero.evade', 'Socket_Chest'), vfx(.05, 'evade'), step(.8)]))
    c.append(Act('hit', .3, [(0, {**STANCE, 'hips_pos': (0, -.03, -.08), 'chest': (0, 4, 2)}), (.22, dict(hips=(-7, 6, 0), hips_pos=(.03, -.14, -.12), spine=(-9, 10, 4), chest=(-15, 22, 9), neck=(-6, 6, 4), head=(-14, 20, 10), foot_R=(-.06, -.30, 0, 0, 40), sw=(-.42, .16, -.36, -66, -22, -58), upperarm_L=(26, 0, -10), forearm_L=(58, 0, 0)), 'out3'),
                             (.45, dict(hips=(0, 0, 0), hips_pos=(.02, -.10, -.14), spine=(2, 4, 2), chest=(4, 8, 4), head=(4, 10, 4), foot_R=(-.06, -.28, 0, 0, 40), sw=(-.38, .15, -.43, -52, -32, -58)), 'inout'), (1, {}, 'inout')],
                 base=STANCE, overlap=.02, springs=FAST, events=[cue(.0, 'hero.hurt', 'Socket_Chest')]))
    # stunned: hanging on the planted sword
    st = dict(hips=(12, 8, 0), hips_pos=(.03, -.02, -.17), spine=(14, 4, 0), chest=(15, 6, 0), neck=(10, 0, 0), head=(20, 0, 0), foot_L=(.05, .16, 0, 0, 22), foot_R=(-.09, -.16, 0, 0, 40), upperarm_L=(26, 0, -34), forearm_L=(18, 0, 0), sw=(-.26, .34, .02, 0, -84, 20), open=.5)
    c.append(Act('stun', 1.4, [(0, dict(hips_pos=(.05, -.02, -.17), chest=(15, 8, 6), head=(20, 6, 9))), (.25, dict(hips_pos=(.0, .03, -.19), chest=(20, 4, 0), head=(26, 0, 0), sw=(-.24, .30, .05, 0, -84, 20))), (.5, dict(hips_pos=(-.04, -.02, -.17), chest=(15, 2, -6), head=(18, -6, -9))), (.75, dict(hips_pos=(.0, -.05, -.155), chest=(10, 5, 0), head=(14, 0, 0), sw=(-.25, .38, .0, 0, -84, 20)))],
                 base={**STANCE, **st}, loop=True, overlap=.10, springs=SPR))
    knees = dict(hips=(6, 10, 0), hips_pos=(.02, .02, -.55), spine=(12, 6, 2), chest=(16, 8, 4), neck=(10, 0, 0), head=(24, -4, 6), foot_L=(.05, -.36, .04, -62, 14), foot_R=(-.05, -.42, .04, -62, 20), sw=(-.36, .34, -.52, -34, -22, -50), upperarm_L=(10, 0, -34), forearm_L=(26, 0, 0), open=.7)
    prone = dict(hips=(86, 6, 3), hips_pos=(.02, .0, -.735), spine=(-4, 3, 4), chest=(-4, 4, 6), neck=(-4, 14, 4), head=(-4, 34, 6), foot_L=(.09, -1.04, .06, -80, 14), foot_R=(-.13, -1.0, .06, -80, 24), open=.7,
                 sw=(-.46, .30, -.10, -40, -3, 0), reach_L=(.52, .92, .10), reach_w_L=1.0)
    c.append(Act('death', .9, [(0, {**STANCE, 'chest': (0, 2, 0)}), (.13, dict(hips=(-10, 6, 0), hips_pos=(.02, -.12, -.10), spine=(-10, 8, 4), chest=(-18, 14, 8), neck=(-8, 0, 0), head=(-20, 8, 8), foot_R=(-.06, -.28, 0, 0, 40), sw=(-.42, .16, -.34, -62, -24, -55), open=.5, upperarm_L=(20, 0, -4), forearm_L=(40, 0, 0)), 'out3'),
                               (.24, dict(hips=(-4, 8, 0), hips_pos=(.02, -.10, -.18), spine=(-2, 8, 4), chest=(-4, 12, 6), head=(0, 6, 6), foot_L=(.05, .02, 0, -10, 16), foot_R=(-.06, -.24, 0, -14, 36), sw=(-.38, .24, -.44, -52, -28, -55)), 'inout'), (.44, knees, 'in'),
                               (.55, {**knees, 'hips_pos': (.02, .04, -.54), 'chest': (20, 10, 6), 'head': (30, -4, 8)}, 'out'), (.70, {**mix(knees, prone, .5), 'hips': (48, 8, 2), 'hips_pos': (.02, .10, -.55), 'foot_L': (.07, -.64, .07, -72, 14), 'foot_R': (-.09, -.64, .07, -72, 22), 'head': (-10, 14, 8), 'reach_L': (.44, .80, .42), 'reach_w_L': .8, 'sw': (-.42, .34, -.34, -36, -14, -20)}, 'in'),
                               (.82, {**prone, 'hips_pos': (.02, .02, -.70), 'spine': (-8, 3, 4), 'head': (-18, 30, 6), 'sw': (-.46, .30, -.05, -38, 0, -4), 'reach_L': (.50, .90, .14)}, 'linear'), (.89, prone, 'out'),
                               (.93, {**prone, 'hips_pos': (.02, .0, -.715)}, 'out'), (1, prone, 'in')],
                 base={**STANCE, 'reach_L': (.50, .60, .30)}, overlap=0, springs=springs(cape=dict(stiffness=70, damping=11, gravity=.42, inertia=.5, floor=.10), spread=.25, tab=dict(stiffness=110, damping=14, gravity=.1, inertia=.2, floor=.11), bells=dict(stiffness=120, damping=9, gravity=.7, inertia=.5, floor=.09)),
                 events=[cue(.0, 'hero.death', 'Socket_Chest'), vfx(.0, 'herodeath'), step(.44)]))
    rest_ = dict(hips=(4, 0, 0), hips_pos=(0, .0, -.49), spine=(12, 0, 0), chest=(14, 0, 0), neck=(8, 0, 0), head=(22, 0, 0), foot_L=(.05, .30, 0, 0, 12), foot_R=(-.03, -.42, .05, -58, 8), sw=(-.03, .44, .26, 0, -86, 10), grip=1.0, open=0.0)
    c.append(Act('spawn', .9, [(0, rest_), (.22, {**rest_, 'chest': (16, 0, 0), 'head': (18, 0, 0)}, 'inout'), (.42, {**rest_, 'hips_pos': (0, .10, -.40), 'chest': (18, 0, 0), 'hips': (14, 0, 0), 'head': (-6, 0, 0)}, 'inout'),
                               (.70, dict(hips=(1, -8, 0), hips_pos=(0, .04, -.03), spine=(-1, 0, 0), chest=(-6, -2, 0), head=(-8, 10, 0), foot_L=(.04, .22, 0, 0, 12), foot_R=(-.05, -.18, .02, -14, 30), sw=(-.24, .38, -.10, -14, -62, -40), grip=0.0, open=.1), 'inout'), (1, {}, 'inout')],
                 base=STANCE, overlap=.02, springs=SPR, events=[cue(.0, 'hero.respawn', SG), vfx(.0, 'gravespawn'), step(.62)]))
    return c


def clips():
    return moves() + combo() + skills() + body()


def sunk(arm, lo, cl, warn=.035):
    """Parts that go through the floor, with the worst depth and frame."""
    names = [m['name'] for m in json.loads(lo['mg_parts'])]
    part = get_attr(lo, 'mg_part').astype(int).ravel()
    for c in cl:
        worst = {}
        for f in range(0, c.frames + 1, max(1, c.frames // 14)):
            A.play(arm, c.name, f)
            z = co(lo.evaluated_get(bpy.context.evaluated_depsgraph_get()))[:, 2]
            for i in np.unique(part[z < -warn]):
                v = float(z[part == i].min())
                if v < worst.get(names[i], (0, 0))[0]:
                    worst[names[i]] = (round(v, 2), f)
        if worst:
            log(f'below the floor in {c.name}:', worst)
    A.rest(arm)


def write_all(arm, cl):
    R = A.Rig(arm)
    rep = {}
    for c in cl:
        A.write(arm, c, solve(R, c, rep))
    A.rest(arm)
    for n, r in rep.items():
        z = r.pop('tip_z_all')
        log(f'{n:9s}', r, 'tip', z if n in ('guard', 'core', 'ultimate', 'spawn', 'stun', 'death') else '')
    return cl
