"""Pose DSL -> one baked action per clip (30 fps, in place). See README 'Animation' for the axes."""
import json
import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from .rig import table
from .util import log, unit

FWD, UP, LEFT = Vector((0, -1, 0)), Vector((0, 0, 1)), Vector((1, 0, 0))
_CENTER = ('root', 'hips', 'spine', 'chest', 'neck', 'head')


class Clip:
    """One animation. keys = [(t, pose) or (t, pose, ease)], t in 0..1, pose = {bone: (x, y, z) degrees, 'hips_pos': (side, fwd, up) m, ...}.

    base: pose merged under every key (the stance). loop: closes exactly. ease of a key = how the pose arrives there.
    feet: 'plant' (IK, feet stay at their rest place unless foot_L / foot_R keys move them) or 'fk'.
    gait: dict(stride=metres per loop, lift=.1, duty=.6, width=1, heel=35, toe=15) generates sliding-free foot targets.
    overlap: seconds of follow-through from pelvis to hands and head; lag: {bone: seconds} on top of it.
    breathe: (degrees, cycles); noise: degrees of slow drift; springs: {chain or '*': dict(stiffness, damping, gravity, inertia, wind)}.
    grip: metres: left hand holds the right-hand weapon at this distance along the blade axis (negative = below the right hand);
    a pose may blend it with 'grip': 0..1. elbow: (out, fwd, up), where the elbow goes when 'reach' bends an arm. events: list of AnimEvent dicts, footsteps are added for gaits.
    'swell_<bone>': (across, along) in a pose: how much a bone and all it carries grows, 0 = as built, -.5 = half. For what melts.
    """

    def __init__(self, name, seconds, keys, loop=False, base=None, ease='smooth', feet='plant', gait=None, overlap=0.0, lag=None,
                 breathe=None, noise=0.0, springs=None, grip=None, stride=None, events=(), seed=0, elbow=(.55, -.55, -.7)):
        self.elbow = elbow
        self.name, self.seconds, self.loop, self.feet, self.gait = name, seconds, loop, feet, gait
        self.overlap, self.lag, self.breathe, self.noise, self.springs = overlap, lag or {}, breathe, noise, springs or {}
        self.grip, self.seed, self.events = grip, seed, [dict(e) for e in events]
        self.stride = stride if stride is not None else (gait or {}).get('stride')
        self.frames = max(1, round(seconds * 30))
        ks = [(k[0], {**(base or {}), **k[1]}, k[2] if len(k) > 2 else ease) for k in (keys or [(0, {})])]
        if loop and ks[-1][0] < 1:
            ks.append((1.0, ks[0][1], ks[0][2]))
        if not loop and ks[-1][0] < 1:
            ks.append((1.0, ks[-1][1], 'hold'))
        self.keys = ks

    @property
    def duration(self):
        return self.frames / 30


def mirror_pose(p, feet='plant'):
    """Swap left and right. feet='fk' when foot_L / foot_R hold degrees instead of planted offsets."""
    out = {}
    for k, v in p.items():
        k2 = k[:-2] + ('_R' if k.endswith('_L') else '_L') if k.endswith(('_L', '_R')) else k
        if k in _CENTER or k in ('hips_pos',):
            v = (-v[0], v[1], v[2]) if k == 'hips_pos' else (v[0], -v[1], -v[2])
        elif (k.startswith('foot_') and feet != 'fk') or k in ('reach_L', 'reach_R'):
            v = (-v[0], *v[1:4], *[-x for x in v[4:5]])
        out[k2] = v
    return out


def blend(a, b, f):
    """Pose between a and b (missing bones count as 0)."""
    z = lambda v: np.asarray(v, float)
    return {k: tuple(z(a.get(k, np.zeros_like(z(b.get(k, 0))))) * (1 - f) + z(b.get(k, np.zeros_like(z(a.get(k, 0))))) * f) if np.ndim(a.get(k, b.get(k))) else a.get(k, 0) * (1 - f) + b.get(k, 0) * f for k in {**a, **b}}


_EASE = {
    'linear': lambda x: x, 'in': lambda x: x * x, 'in3': lambda x: x ** 3, 'out': lambda x: 1 - (1 - x) ** 2, 'out3': lambda x: 1 - (1 - x) ** 3,
    'inout': lambda x: x * x * (3 - 2 * x), 'snap': lambda x: 1 - (1 - x) ** 5, 'hold': lambda x: 0.0 * x + (x >= 1),
    'back': lambda x: 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2,
}


class _Track:
    """Channel values over time with one ease per segment."""

    def __init__(self, clip, name, default):
        self.t = np.array([k[0] for k in clip.keys], float)
        v = [k[1].get(name, default) for k in clip.keys]
        n = max(np.size(x) for x in v)
        self.v = np.array([np.resize(np.concatenate([np.atleast_1d(np.asarray(x, float)), np.zeros(n)])[:n], n) for x in v])
        self.e = [k[2] for k in clip.keys]
        self.loop = clip.loop
        t, V = self.t, self.v
        self.m = np.zeros_like(V)
        k = len(t)
        for i in range(k):
            if 0 < i < k - 1:
                a, b, ta, tb = V[i - 1], V[i + 1], t[i - 1], t[i + 1]
            elif self.loop and k > 2:
                a, b, ta, tb = V[-2], V[1], t[-2] - 1, t[1]
                if i == k - 1:
                    ta, tb = t[-2], 1 + t[1]
            else:
                continue
            m = (b - a) / max(tb - ta, 1e-6)
            lo, hi = np.minimum(a, b), np.maximum(a, b)
            self.m[i] = np.where((V[i] <= lo) | (V[i] >= hi), 0, m)      # flat at extremes: no overshoot

    def __call__(self, x):
        x = x % 1.0 if self.loop and not 0 <= x <= 1 else min(max(x, 0.0), 1.0)
        i = int(np.clip(np.searchsorted(self.t, x, 'right') - 1, 0, len(self.t) - 2))
        d = max(self.t[i + 1] - self.t[i], 1e-6)
        s = min(max((x - self.t[i]) / d, 0), 1)
        a, b, e = self.v[i], self.v[i + 1], self.e[i + 1]
        if e == 'smooth':
            s2, s3 = s * s, s * s * s
            return a * (2 * s3 - 3 * s2 + 1) + self.m[i] * d * (s3 - 2 * s2 + s) + b * (3 * s2 - 2 * s3) + self.m[i + 1] * d * (s3 - s2)
        return a + (b - a) * _EASE[e](s)


_FOLLOW = {'hips': 0, 'spine': .25, 'chest': .5, 'neck': .75, 'head': 1, 'clavicle': .5, 'upperarm': .65, 'forearm': 1, 'hand': 1.4}


class Rig:
    """Rest data of an armature and the pose evaluator."""

    def __init__(self, arm):
        self.arm, self.t = arm, table(arm)
        self.order = []
        while len(self.order) < len(self.t):
            for b, d in self.t.items():
                if b not in self.order and (d['parent'] is None or d['parent'] in self.order):
                    self.order.append(b)
        self.rest = {b: arm.data.bones[b].matrix_local.copy() for b in self.t}
        self.head = {b: Vector(self.t[b]['head']) for b in self.t}
        self.tail = {b: Vector(self.t[b]['tail']) for b in self.t}
        self.dir = {b: (self.tail[b] - self.head[b]).normalized() for b in self.t}
        self.axes = {b: self._axes(b) for b in self.t}
        self.sock = {k: (v['bone'], Matrix(v['matrix'])) for k, v in json.loads(arm.get('mg_sockets', '{}')).items()}

    def _axes(self, b):
        """Rotation axes for (x, y, z): see README."""
        base, right = b.rsplit('_', 1)[0], b.endswith('_R')
        m = -1 if right else 1
        if not b.endswith(('_L', '_R')) or self.t[b]['chain']:
            return LEFT, UP, -FWD                                      # lean forward, turn left, tilt left
        d = self.dir[b]
        if base == 'clavicle':
            return UP * -m, d, FWD * m                                # shoulder forward, roll, raise
        if base in ('foot', 'toe'):
            return -LEFT, UP * m, FWD * -m                             # toes up, turn out, roll out
        x = d.cross(FWD).normalized()                                  # swings the limb towards the front
        if base == 'shin':
            x = -x                                                     # bend the knee
        return x, d * m * (-1 if base == 'thigh' else 1), (FWD - d * d.dot(FWD)).normalized() * m   # swing, twist, raise sideways

    def delta(self, b, e):
        """Euler degrees -> rotation in armature space."""
        ax = self.axes[b]
        q = Quaternion(ax[2], math.radians(e[2])) @ Quaternion(ax[0], math.radians(e[0])) @ Quaternion(ax[1], math.radians(e[1]))
        if len(e) > 3 and e[3]:                                        # sweep: turn the raised limb about the vertical, + = inwards
            q = Quaternion(UP, math.radians(e[3]) * (1 if b.endswith('_R') else -1)) @ q
        return q.to_matrix().to_4x4()

    def carry(self, P, b):
        """Matrix of b when it only follows its parent."""
        p = self.t[b]['parent']
        return P[p] @ self.rest[p].inverted() @ self.rest[b] if p else self.rest[b].copy()

    def fk(self, P, b, e, loc=None):
        M = self.carry(P, b)
        R = self.rest[b].to_3x3().to_4x4()
        M = M @ R.inverted() @ self.delta(b, e) @ R
        if loc is not None:
            M.translation = M.translation + loc
        P[b] = M
        return M

    def two_bone(self, P, a, b, target, pole, want=None):
        """Aim bones a -> b so that the tail of b reaches target (armature space); pole = direction of the joint, want = the same in the rest pose."""
        A = self.carry(P, a)
        o = A.translation.copy()
        l1, l2 = (self.tail[a] - self.head[a]).length, (self.tail[b] - self.head[b]).length
        d = target - o
        L = min(max(d.length, abs(l1 - l2) + 1e-3), (l1 + l2) * 0.9995)
        d.normalize()
        p = pole - d * pole.dot(d)
        p = p.normalized() if p.length > 1e-4 else d.orthogonal().normalized()
        c = (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L)
        s = math.sqrt(max(0.0, 1 - c * c))
        joint = o + (d * c + p * s) * l1
        # rest pole: direction of the joint off the straight line in the rest pose
        rd = (self.tail[b] - self.head[a]).normalized()
        rp = (self.head[b] - self.head[a]) - rd * (self.head[b] - self.head[a]).dot(rd)
        base = a.rsplit('_', 1)[0]
        want = want or (FWD if base == 'thigh' else -FWD)
        rp = rp.normalized() if rp.length > 1e-3 and rp.normalized().dot(want) > 0.2 else (want - rd * want.dot(rd)).normalized()
        for bone, frm, to in ((a, o, joint), (b, joint, o + d * L)):
            r0, r1 = self.dir[bone], (to - frm).normalized()
            q0, q1 = (rp - r0 * rp.dot(r0)).normalized(), (p - r1 * p.dot(r1)).normalized()
            F0, F1 = Matrix((r0, q0, r0.cross(q0))).transposed(), Matrix((r1, q1, r1.cross(q1))).transposed()
            M = (F1 @ F0.transposed() @ self.rest[bone].to_3x3()).to_4x4()
            M.translation = frm
            P[bone] = M
        return joint

    def socket(self, P, name):
        b, M = self.sock[name]
        return P[b] @ self.rest[b].inverted() @ M


def _gait(R, g, sfx, t):
    """Foot path of a walk or run: (fwd offset, lift of the ball, foot pitch)."""
    S, duty = g['stride'], g.get('duty', .6)
    ph = (t + (0.0 if sfx == '_L' else 0.5)) % 1.0
    heel, toe = g.get('heel', 35), g.get('toe', 14)
    half = S * duty / 2
    if ph < duty:
        s = ph / duty
        pitch = toe * max(0.0, 1 - s / 0.16) ** 1.5 - heel * max(0.0, (s - 0.62) / 0.38) ** 1.6
        return half - s * 2 * half, 0.0, pitch, True
    s = (ph - duty) / (1 - duty)
    e = s * s * (3 - 2 * s)
    # leave and land with the ground speed so the foot never pops
    v = -S * (1 - duty)
    h = s * s * s - 2 * s * s + s, s * s * s - s * s
    fwd = -half + 2 * half * e + v * (h[0] + h[1])
    lift = g.get('lift', .1) * math.sin(math.pi * s) ** 1.1 * (1 + 0.35 * math.cos(math.pi * s))
    pitch = -heel * (1 - s) ** 1.5 * (1 + 1.2 * s) + toe * s ** 2.5
    return fwd, lift, pitch, False


def solve(R, clip):
    """List of {bone: armature-space matrix} for frames 0..N."""
    names = [b for b in R.t if not R.t[b]['chain']]
    tr = {b: _Track(clip, b, (0, 0, 0)) for b in names if not b.startswith('foot_')}
    hp, gripw, legik = _Track(clip, 'hips_pos', (0, 0, 0)), _Track(clip, 'grip', 1.0), _Track(clip, 'leg_ik', 1.0)
    feet = {s: _Track(clip, 'foot' + s, (0, 0, 0, 0, 0)) for s in ('_L', '_R') if 'foot' + s in R.t}
    reach = {s: (_Track(clip, 'reach' + s, (0, 0, 0)), _Track(clip, 'reach_w' + s, 0.0)) for s in ('_L', '_R') if any('reach' + s in k[1] for k in clip.keys)}
    extra = {k for ks in clip.keys for k in ks[1]} - set(names) - {'swell_' + b for b in R.t} - {'hips_pos', 'grip', 'leg_ik', 'reach_L', 'reach_R', 'reach_w_L', 'reach_w_R'}
    if extra:
        raise KeyError(f'{clip.name}: unknown pose channels {sorted(extra)}')
    rng = np.random.default_rng(clip.seed + 11)
    ph = {b: rng.uniform(0, 6.283, 9) for b in names}
    N, D = clip.frames, clip.duration
    out = []
    for f in range(N + 1):
        t = f / N
        P = {}

        def ang(b):
            base = b.rsplit('_', 1)[0]
            lag = (clip.overlap * _FOLLOW.get(base, 0) + clip.lag.get(b, 0)) / D
            x = t - lag
            v = np.array(tr[b](x if clip.loop else max(x, 0)), float)
            if lag and not clip.loop:                                  # catch up at the end: the last pose is reached
                k = np.clip((t - 0.8) / 0.2, 0, 1)
                v = v * (1 - k) + np.array(tr[b](t), float) * k
            if clip.breathe and base in ('spine', 'chest', 'neck', 'head', 'clavicle', 'upperarm'):
                a, c = clip.breathe
                w = math.sin(2 * math.pi * c * t - {'spine': 0, 'chest': .4, 'clavicle': .7, 'neck': .9, 'head': 1.2, 'upperarm': .9}[base])
                v[:3] += {'spine': (.35, 0, 0), 'chest': (-.8, 0, 0), 'neck': (.3, 0, 0), 'head': (.35, 0, 0), 'clavicle': (0, 0, .9), 'upperarm': (.2, 0, .5)}[base] * np.array(a * w)
            if clip.noise and base in _FOLLOW:
                win = 1.0 if clip.loop else math.sin(math.pi * t) ** 0.5
                for i in range(3):
                    v[i] += clip.noise * win * (0.4 + 0.6 * _FOLLOW[base]) * sum(math.sin(2 * math.pi * (k + 1) * t + ph[b][i * 3 + k]) / (k + 1.5) for k in range(3))
            return v
        if clip.breathe:
            sink = math.sin(2 * math.pi * clip.breathe[1] * t - 0.3) * clip.breathe[0] * 0.0016
        else:
            sink = 0.0
        for b in R.order:
            if b in P or R.t[b]['chain']:
                continue
            base, sfx = b.rsplit('_', 1)[0], b[-2:]
            if b == 'hips':
                h = hp(t)
                R.fk(P, b, ang(b), Vector((h[0], -h[1], h[2] + sink)))
            elif base == 'thigh' and clip.feet != 'fk':
                w = min(max(float(legik(t)[0]), 0.0), 1.0)
                sh, fo, to = 'shin' + sfx, 'foot' + sfx, 'toe' + sfx
                m = 1 if sfx == '_L' else -1
                o = feet[sfx](t)
                o = np.concatenate([o, np.zeros(5)])[:5]
                side, fwd, up, pitch, turn = o[0], o[1], o[2], o[3], o[4]
                if clip.gait:
                    gf, gl, gp, _ = _gait(R, clip.gait, sfx, t)
                    fwd, up, pitch = fwd + gf, up + gl, pitch + gp
                    side += (clip.gait.get('width', 1.0) - 1) * R.head[fo].x
                Q = Quaternion(UP, math.radians(turn) * m) @ Quaternion(-LEFT, math.radians(pitch))
                an, ba = R.head[fo], R.tail[fo]
                heel = Vector((an.x, an.y + (an.y - ba.y) * 0.32, 0))
                piv = Vector((ba.x, ba.y, 0)) if pitch < 0 else heel    # roll over the ball or the heel
                ankle = piv + Q @ (an - piv) + Vector((side, -fwd, up))
                fkP = None
                if w < 0.999:
                    fkP = dict(P)
                    for x in (b, sh, fo, to):
                        if x in R.t:
                            R.fk(fkP, x, ang(x) if x in tr else feet_fk(clip, x, t))
                if w > 0.001:
                    hipsM = P['hips'].to_3x3() @ R.rest['hips'].to_3x3().inverted()
                    pole = (hipsM @ FWD) * 0.6 + FWD * 0.4 + LEFT * m * (0.18 + 0.012 * turn)
                    R.two_bone(P, b, sh, ankle, pole)
                    M = (Q.to_matrix() @ R.rest[fo].to_3x3()).to_4x4()
                    M.translation = P[sh] @ (R.rest[sh].inverted() @ R.head[fo])
                    P[fo] = M
                    if to in R.t:
                        T = R.carry(P, to)
                        if pitch < 0:                                   # toes stay flat while the heel lifts
                            Tq = (Quaternion(UP, math.radians(turn) * m).to_matrix() @ R.rest[to].to_3x3()).to_4x4()
                            Tq.translation = T.translation
                            T = Matrix.Translation(T.translation) @ T.to_quaternion().slerp(Tq.to_quaternion(), 0.85).to_matrix().to_4x4()
                        P[to] = T
                    if fkP:
                        for x in (b, sh, fo, to):
                            if x in P:
                                q = fkP[x].to_quaternion().slerp(P[x].to_quaternion(), w)
                                T = R.carry(P, x).translation
                                P[x] = Matrix.Translation(T) @ q.to_matrix().to_4x4()
                else:
                    P.update(fkP)
            elif base == 'foot':
                R.fk(P, b, feet_fk(clip, b, t))
            else:
                R.fk(P, b, ang(b))
        # hands: reach targets, then the left hand on the weapon
        for sfx, (pos, wt) in reach.items():
            w = min(max(float(wt(t)[0]), 0.0), 1.0)            # 'back' and 'smooth' may overshoot
            if w > 0.001:
                v = pos(t)
                _hand_ik(R, P, sfx, Vector((v[0], -v[1], v[2])), None, w, clip.elbow)
        if clip.grip is not None and 'Socket_RightHand' in R.sock:
            w = min(max(float(gripw(t)[0]), 0.0), 1.0)
            if w > 0.001:
                S = R.socket(P, 'Socket_RightHand')
                L = R.sock['Socket_LeftHand'][1]
                goal = S @ Matrix.Translation((0, 0, clip.grip)) @ L.inverted() @ R.rest['hand_L']
                _hand_ik(R, P, '_L', goal.translation, goal, w)
        out.append(P)
    _springs(R, clip, out)
    return out


def feet_fk(clip, b, t):
    """FK foot degrees; planted clips use foot_L / foot_R for metres, so their FK share keeps the foot at rest."""
    if clip.feet != 'fk':
        return (0.0, 0.0, 0.0)
    v = _Track(clip, b, (0, 0, 0))(t)
    return np.concatenate([v, np.zeros(3)])[:3]


def _hand_ik(R, P, sfx, target, goal, w, elbow=(.55, -.55, -.7)):
    up, fo, ha = 'upperarm' + sfx, 'forearm' + sfx, 'hand' + sfx
    old = {b: P[b].copy() for b in (up, fo, ha)}
    chest = P['chest'].to_3x3() @ R.rest['chest'].to_3x3().inverted()
    out = Vector((elbow[0] if sfx == '_L' else -elbow[0], -elbow[1], elbow[2]))
    R.two_bone(P, up, fo, target, chest @ out, out.normalized() if elbow[2] > 0 else None)
    P[ha] = P[fo] @ old[fo].inverted() @ old[ha] if goal is None else goal.copy()
    for b in (up, fo, ha):
        q = old[b].to_quaternion().slerp(P[b].to_quaternion(), w)
        P[b] = Matrix.Translation(R.carry(P, b).translation) @ q.to_matrix().to_4x4()


_SPRING = dict(stiffness=70.0, damping=9.0, gravity=0.35, inertia=0.5, wind=(0, 0, 0), flutter=0.0, collide=0.0, floor=0.05)


def _springs(R, clip, frames):
    """Cape, robe and chain bones: damped springs that follow the parent, sag with gravity and trail the motion."""
    chains = {}
    for b in R.order:
        c = R.t[b]['chain']
        if c:
            chains.setdefault(c, []).append(b)
    if not chains:
        return
    N, sub = len(frames) - 1, 4
    dt = 1 / 30 / sub
    speed = Vector((0, 1, 0)) * ((clip.stride or 0) / clip.duration)
    for c, bones in chains.items():
        s = {**_SPRING, **clip.springs.get('*', {}), **next((v for k, v in clip.springs.items() if k != '*' and c.startswith(k)), {})}
        wind = Vector((s['wind'][0], -s['wind'][1], s['wind'][2])) + speed * 0.16
        state = {}
        laps = 3 if clip.loop else 1
        for lap in range(laps):
            last = lap == laps - 1
            for f in range(N + 1):
                if lap and f == 0 and clip.loop:
                    if last:
                        for i, b in enumerate(bones):
                            frames[0][b] = prevP[b].copy()
                    continue
                P = frames[f]
                Q = P if last else dict(P)
                for i, b in enumerate(bones):
                    M = R.carry(Q, b)
                    o = M.translation.copy()
                    follow = (M.to_3x3() @ R.rest[b].to_3x3().inverted() @ R.dir[b]).normalized()
                    if b not in state:
                        g0 = (follow * (1 - s['gravity']) - UP * s['gravity']).normalized()
                        state[b] = [g0, Vector((0, 0, 0)), o.copy(), Vector((0, 0, 0))]
                    d, v, po, pv = state[b]
                    L = (R.tail[b] - R.head[b]).length
                    vel = (o - po) / (1 / 30)
                    acc = (vel - pv) * 30
                    if f == 0 and lap == 0:
                        vel, acc = Vector((0, 0, 0)), Vector((0, 0, 0))
                    flut = Vector((math.sin(6.283 * (2 * f / N) + i * 1.3 + len(c)), math.sin(6.283 * (3 * f / N) + i * 1.1), 0)) * s['flutter'] * (i + 1) / len(bones)
                    tgt = (follow * (1 - s['gravity']) - UP * s['gravity'] + wind * (0.5 + 0.5 * i / max(1, len(bones) - 1)) + flut).normalized()
                    k = s['stiffness'] / (1 + 0.55 * i)
                    for _ in range(sub):
                        a = (tgt - d) * k - v * s['damping'] / (1 + 0.25 * i) - acc * (s['inertia'] / L * 0.1)
                        v = v + a * dt
                        d = (d + v * dt)
                        d.normalize()
                        v = v - d * v.dot(d)
                    if s['collide']:
                        d = _collide(R, Q, o, d, L, s['collide'], R.tail[b])
                    floor = min(R.tail[b].z, s['floor'])
                    if o.z + d.z * L < floor:                          # a hem drags along the ground instead of sinking
                        dz = min(max((floor - o.z) / L, -1), 0.2)
                        hz = (Vector((R.tail[b].x, R.tail[b].y, 0)).normalized() + Vector((d.x, d.y, 0)) * 0.6).normalized()
                        d = hz * math.sqrt(1 - dz * dz) + UP * dz
                        v = v * 0.5
                    q = follow.rotation_difference(d)
                    Q[b] = Matrix.Translation(o) @ (q @ M.to_quaternion()).to_matrix().to_4x4()
                    state[b] = [d, v, o, vel]
                prevP = Q
        if clip.loop:                                                   # exact closure
            for b in bones:
                frames[N][b] = frames[0][b].copy()


def _collide(R, P, o, d, L, r, rest_tail):
    p = o + d * L
    for a in ('thigh_L', 'thigh_R', 'shin_L', 'shin_R'):
        if a not in P:
            continue
        h = P[a].translation
        e = P[a] @ (R.rest[a].inverted() @ R.tail[a])
        ax = e - h
        t = min(max((p - h).dot(ax) / ax.length_squared, 0), 1)
        n = p - (h + ax * t)
        back = Vector((0, 1 if rest_tail.y > 0 else -1, 0))
        n.z = 0
        if n.length < r:
            out = n + back * r * 0.6
            p = (h + ax * t) + out.normalized() * r
    return (p - o).normalized()


def write(arm, clip, frames=None):
    """Solve a clip and store it as the action clip.name (layered action, one slot). Returns the solved frames."""
    R = Rig(arm)
    fr = frames or solve(R, clip)
    old = bpy.data.actions.get(clip.name)
    if old:
        bpy.data.actions.remove(old)
    act = bpy.data.actions.new(clip.name)
    slot = act.slots.new(id_type='OBJECT', name=arm.name)
    bag = act.layers.new('base').strips.new(type='KEYFRAME').channelbag(slot, ensure=True)
    n = len(fr)
    t = np.arange(n, dtype=np.float32)
    for b in R.order:
        Ri = R.rest[b].inverted()
        p = R.t[b]['parent']
        q = np.empty((n, 4))
        loc = np.empty((n, 3))
        prev = None
        for f, P in enumerate(fr):
            B = (Ri @ R.rest[p] @ P[p].inverted() @ P[b]) if p else Ri @ P[b]
            x = B.to_quaternion()
            if prev is not None and x.dot(prev) < 0:
                x.negate()
            prev = x
            q[f], loc[f] = x, B.translation
        path = f'pose.bones["{b}"].'
        chans = [(path + 'rotation_quaternion', i, q[:, i]) for i in range(4)]
        if b == 'hips':
            chans += [(path + 'location', i, loc[:, i]) for i in range(3)]
        swell = 'swell_' + b
        if any(swell in k[1] for k in clip.keys):                       # along the bone is its own y
            tr = _Track(clip, swell, (0, 0))
            s = np.maximum(1 + np.array([tr(f / (n - 1)) for f in range(n)]), .01)
            chans += [(path + 'scale', i, s[:, j]) for i, j in enumerate((0, 1, 0))]
        for dp, i, val in chans:
            fc = bag.fcurves.new(dp, index=i)
            fc.keyframe_points.add(n)
            fc.keyframe_points.foreach_set('co', np.column_stack([t, val]).astype(np.float32).ravel())
            fc.keyframe_points.foreach_set('interpolation', np.full(n, 1, np.int32))
            fc.update()
    act.use_fake_user = True
    act.use_frame_range = True
    act.frame_start, act.frame_end = 0, n - 1
    if clip.gait and not any(e['type'] == 'footstep' for e in clip.events):
        clip.events += [dict(type='footstep', t=round(x, 3), socket='Socket_Ground') for x in (0.0, 0.5)]
    clip.events.sort(key=lambda e: e['t'])
    return fr


def play(arm, name, frame=0):
    """Show one frame of an action."""
    act = bpy.data.actions[name]
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act
    ad.action_slot = act.slots[0]
    bpy.context.scene.frame_set(int(frame), subframe=float(frame) % 1)


def rest(arm):
    if arm.animation_data:
        arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.matrix_basis.identity()
    bpy.context.view_layer.update()


def write_all(arm, clips):
    for c in clips:
        write(arm, c)
    rest(arm)
    log(f'{len(clips)} clips:', ', '.join(f'{c.name} {c.duration:.2f}s' for c in clips))
    return clips


def ground_report(arm, LO, clips, warn=0.06):
    """Lowest vertex per clip phase; warns when the mesh sinks into the floor or floats."""
    out = {}
    for c in clips:
        z = []
        for i in range(5):
            play(arm, c.name, c.frames * i / 4)
            low = 1e9
            for o in (LO if isinstance(LO, (list, tuple)) else [LO]):
                ev = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
                a = np.empty(len(ev.data.vertices) * 3, np.float32)
                ev.data.vertices.foreach_get('co', a)
                low = min(low, float(a[2::3].min()))
            z.append(round(low, 3))
        out[c.name] = z
        if min(z) < -warn:
            log(f'WARN {c.name}: mesh goes {min(z):.3f} m below the ground {z}')
    rest(arm)
    return out
