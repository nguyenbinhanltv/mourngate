"""Clips of the Rimebinder. Hand solver, cloth and pose tools come from penitent_anim.py; new here: a free left hand that is aimed like the
weapon, a staff that stands on the ground while he walks past it, and every pose.

He moves the other way round from the Penitent: the trunk stays upright, the limbs draw one long line and then hold it.
Channels on top of those of penitent_anim:
  sw    as there. roll -90 keeps the bell in front of an upright staff and below a levelled one.
  lh    (side, forward, up, az, el, roll): middle of the left palm from the middle of the chest, where the fingers point, and where the palm
        looks: -90 down (ahead when the fingers point up), -180 to his right, -270 up. Written down to -330 and not as +90, so that the way from
        one pose to the next leads past the raised thumb: past 0, the thumb down, no arm turns. `lw` 0..1 blends it with the arm channels.
  open  left fingers: 1 stretched, 0 loose, -1 a fist
  stick 0..1: the foot of the staff stands at butt = (side, forward, up) in figure space, the fist only leads the shaft
"""
import math
from types import SimpleNamespace

import numpy as np
from mathutils import Matrix, Quaternion, Vector

import penitent_anim as AN
from mg import animate as A
from mg.util import log
from penitent_anim import FWD, LEFT, UP, Act, Arm, blade, cue, frame_of, mix, pauldron, step, strike, sunk, vfx  # noqa: F401

CHEST = Vector((0, 0, 1.42))
BUTT = 1.02                                                              # staff_rime: foot of the shaft below the fist
AN.SPECIAL = ('sw', 'grip', 'open', 'lh', 'lw', 'stick', 'butt')
AN.TIMING.update(attack1=(.14, .04, .22, .3), attack2=(.13, .04, .22, .3), attack3=(.2, .05, .3, .3), core=(.24, .06, .3, .4), tactical=(.24, .1, .22, .3), guard=(.12, .06, .2, .2),
                 ultimate=(.5, .2, .35, .5))                             # (windup, active, recover, cancelAt) from src/game/sim/tuning.ts
ROUND = np.radians(np.arange(-150, 151, 15))                             # a staff is round: it may turn in the fist as far as the wrist likes
FLICK = 36                                                               # degrees the free hand turns against its forearm in one frame of 1/30 s, at most
TILT = 5                                                                 # degrees the shaft lies off straight across the palm
GRIP = -.26                                                              # left hand below the right one


def held(a, b, f):
    """As `mix`, but the free hand stays all the way where its channel `lh` puts it. A pose with both hands on the staff names no place for it: then the other one counts."""
    lh = a.get('lh') or b.get('lh')
    return mix({'lw': 1.0, 'lh': lh, **a}, {'lw': 1.0, 'lh': lh, **b}, f)


def palm(R, v, o):
    """Frame of the left fist socket for a hand that points along (az, el) with the palm turned to roll."""
    f, n = blade(*v[3:6])
    t = n.cross(f)
    S = frame_of(t * math.cos(math.radians(TILT)) + f * math.sin(math.radians(TILT)), f)
    S.translation = o + LEFT * v[0] + FWD * v[1] + UP * v[2]
    return S


def calm(R, arm, fr, G, loop):
    """A hand turns with its forearm, and no faster than FLICK: what is quicker starts earlier and ends later. Counted in twist and bend from the hand at rest,
    so that the way from one pose to the next always leads through the middle and never round the back. The wrist stays where it was, the fist on the shaft
    as it is, and so do the first and the last frame."""
    rot = lambda P, b: (P[b].to_3x3() @ R.rest[b].to_3x3().inverted()).to_quaternion()
    d, base, q = R.dir[arm.fo], [], []
    for P in fr:
        up, fo = rot(P, arm.up), rot(P, arm.fo)
        base.append((up @ d).rotation_difference(fo @ d) @ up)             # the forearm as the elbow alone would carry it
        L = base[-1].inverted() @ rot(P, arm.ha)
        tw = 2 * math.atan2(Vector((L.x, L.y, L.z)).dot(d), L.w)
        tw = (tw + math.pi) % (2 * math.pi) - math.pi
        L = Quaternion(d, -tw) @ L
        q.append((tw, *(L if L.w > 0 else -L).to_exponential_map()))
    q, top = np.array(q), math.radians(FLICK)
    free = np.array([g < .5 and (loop or 0 < f < len(fr) - 1) for f, g in enumerate(G)])
    pace = lambda: np.linalg.norm(np.diff(q, axis=0), axis=1)
    for _ in range(300):
        fast = pace() > top
        if not fast.any():
            break
        move = free & (np.append(fast, False) | np.insert(fast, 0, False))
        e = np.concatenate([q[-2:-1], q, q[1:2]] if loop else [q[:1], q, q[-1:]])
        q = np.where(move[:, None], (e[:-2] + 2 * e[1:-1] + e[2:]) / 4, q)
    for P, B, (tw, *s) in zip(fr, base, q):
        T, bend = P[arm.fo].translation.copy(), Vector(s)
        P[arm.fo] = Matrix.Translation(T) @ ((B @ Quaternion(d, tw * .6)).to_matrix() @ R.rest[arm.fo].to_3x3()).to_4x4()
        L = Quaternion(d, tw) @ (Quaternion(bend.normalized(), bend.length) if bend.length > 1e-6 else Quaternion())
        P[arm.ha] = Matrix.Translation(R.carry(P, arm.ha).translation) @ ((B @ L).to_matrix() @ R.rest[arm.ha].to_3x3()).to_4x4()
    arm.rep['turn_L'], arm.rep['twist_L'] = np.degrees(pace()).tolist(), np.degrees(np.abs(q[:, 0])).tolist()


def solve(R, clip, report=None):
    rep = {}
    keep, A._springs = A._springs, lambda *a: None
    try:
        fr = A.solve(R, clip)
    finally:
        A._springs = keep
    tk = {k: AN.A._Track(clip.special, k, d) for k, d in (('sw', STANCE['sw']), ('lh', STANCE['lh']), ('lw', 0.0), ('grip', 0.0), ('open', 0.0), ('stick', 0.0), ('butt', STANCE['butt']))}
    N = len(fr) - 1
    old = [{b: M.copy() for b, M in P.items()} for P in fr]
    at = lambda k, f: tk[k](f / N)
    one = lambda k, f: min(max(float(at(k, f)[0]), 0.0), 1.0)
    right, left = Arm(R, '_R', rep), Arm(R, '_L', rep)
    right.rolls = ROUND
    mid = [P['chest'] @ (R.rest['chest'].inverted() @ CHEST) for P in fr]
    S, C = [], []
    for f, P in enumerate(fr):
        v = at('sw', f)
        d, e = blade(*v[3:6])
        p = mid[f] + LEFT * v[0] + FWD * v[1] + UP * v[2]
        k = one('stick', f)
        if k > 0:
            b = at('butt', f)
            b = LEFT * b[0] + FWD * b[1] + UP * b[2]
            d2 = (p - b).normalized()
            p = p.lerp(b + d2 * BUTT, k)
            d = d.lerp(d2, k).normalized()
        S.append(frame_of(d, e))
        S[-1].translation = p
        C.append(right.costs(P, S[-1], right.shoulder(P, (S[-1] @ right.back).translation, 1.0)))
    q = right.path(C, clip.loop)
    right.ease(fr, S, q, old, [1 - one('stick', f) for f in range(N + 1)], clip.loop)     # not while the staff stands on the ground
    real = [P['hand_R'] @ R.rest['hand_R'].inverted() @ right.sock for P in fr]
    slid = left.slide(fr, real, GRIP, -.12, [one('grip', f) for f in range(N + 1)], clip.loop)
    # left hand, first free in the air, then on the shaft wherever the right one really is
    for w, rolls, goal in (('lw', np.radians(np.arange(-24, 25, 12)), lambda f: palm(R, at('lh', f), mid[f])), ('grip', Arm.L_ROLL, lambda f: real[f] @ Matrix.Translation((0, 0, slid[f])))):
        G = [one(w, f) for f in range(N + 1)]
        if max(G) < .001:
            continue
        left.rolls = rolls
        was = [{b: P[b].copy() for b in (left.cl, left.up, left.fo, left.ha)} for P in fr]
        H = [goal(f) for f in range(N + 1)]
        C = [left.costs(P, H[f], left.shoulder(P, (H[f] @ left.back).translation, G[f])) * max(G[f], .02) for f, P in enumerate(fr)]
        for f in range(N + 1):                                           # on the way from the air to the shaft the hand turns by the short way, and not by much more than a quarter
            if w == 'grip' and .001 < G[f] < .999:
                a = np.array([math.degrees(was[f][left.ha].to_quaternion().rotation_difference((H[f] @ Matrix.Rotation(r, 4, 'Z') @ left.back).to_quaternion()).angle) for r in rolls])
                C[f] = C[f] + np.maximum(np.minimum(a, 360 - a) - 90, 0) ** 2 / 400
        q = left.path(C, clip.loop)
        for f, P in enumerate(fr):
            if G[f] > .001:
                left.place(P, H[f], q[f, 0], q[f, 1], G[f], was[f])
    calm(R, left, fr, [one('grip', f) for f in range(N + 1)], clip.loop)
    for f, P in enumerate(fr):
        g = one('grip', f)
        fingers(R, P, float(at('open', f)[0]) * (1 - g) - 1.1 * g)         # a hand on the shaft closes on it
        R_ = R.carry(P, 'fingers_R')
        P['fingers_R'] = R_
        pauldron(R, P, '_L', 30)
        pauldron(R, P, '_R', 30, .65)                                      # the staff leads this arm across him: a shell that stays behind lets the sleeve through
    A._springs(R, clip, fr)
    ripple(R, clip, fr)
    if clip.loop:
        fr[N] = {b: M.copy() for b, M in fr[0].items()}
    if report is not None:
        tip = [M @ Vector((0, 0, .86)) for M in real]
        report[clip.name] = {k: round(max(v), 2 if 'miss' in k else 0) for k, v in rep.items()} | {'butt_z': round(min((M @ Vector((0, 0, -BUTT))).z for M in real), 2), 'tip_z': (round(min(p.z for p in tip), 2), round(max(p.z for p in tip), 2))}
    return fr


def fingers(R, P, op):
    b, d = 'fingers_L', R.dir['hand_L']
    ax = Vector((-.7, 0, -.7)).cross(d).normalized()
    r = R.rest[b].to_3x3()
    q = Quaternion(ax, math.radians(24 * op if op > 0 else 66 * op)).to_matrix()
    P[b] = R.carry(P, b) @ (r.inverted() @ q @ r).to_4x4()


RIPPLE = dict(run=(7, 2), evade=(10, 1.5), walk=(2, 2))                  # degrees, waves per clip: frozen cloth beats, it does not flow


def ripple(R, clip, fr):
    amp, laps = RIPPLE.get(clip.name, (0, 0))
    chains = {}
    for b in R.order:
        c = R.t[b]['chain']
        if c and c.startswith('coat') and not c.endswith('f'):
            chains.setdefault(c, []).append(b)
    N = len(fr) - 1
    for k, (c, bones) in enumerate(chains.items() if amp else ()):
        for f, P in enumerate(fr):
            for i, b in enumerate(bones):
                a = amp * (.4 + .5 * i) * math.sin(6.2832 * (laps * f / N - .25 * i) + k * 1.1)
                P[b] = Matrix.Translation(R.carry(P, b).translation) @ (Quaternion(LEFT, math.radians(a)).to_matrix() @ P[b].to_3x3()).to_4x4()


def springs(coat=None, spread=0.0, **kw):
    """Spring table of a clip; spread fans the coat out sideways. Stiff with frost: high stiffness, little gravity."""
    c = {**dict(stiffness=100, damping=12, gravity=.12, inertia=.4, collide=.15, floor=.10), **(coat or {})}
    w = c.pop('wind', (0, 0, 0))
    out = {'*': dict(stiffness=80, damping=9, gravity=.6, inertia=.5)}
    for n, k in (('coatLf', .5), ('coatLs', 1), ('coatLb', .3), ('coatRb', -.3), ('coatRs', -1), ('coatRf', -.5)):
        out[n] = {**c, 'wind': (w[0] + spread * k, w[1], w[2])} | (dict(collide=0) if n[-1] == 's' else dict(collide=.10, stiffness=c['stiffness'] * 1.5, damping=c['damping'] * 1.5, gravity=c['gravity'] + .14) if n[-1] == 'f' else {})     # the sides hang, the front panels lie on the thigh and settle at once, the train minds the legs
    sl = dict(stiffness=70, damping=8, gravity=.85, inertia=.7)
    return {**out, 'sleeveL': sl, 'sleeveR': sl, 'bells': dict(stiffness=110, damping=4, gravity=.8, inertia=.9), **kw}


SPR = springs()
FAST = springs(coat=dict(stiffness=85, damping=10, gravity=.16, inertia=.62))
SW, SL, SG, SC = 'Socket_RightHand', 'Socket_LeftHand', 'Socket_Ground', 'Socket_Chest'

# --- poses -----------------------------------------------------------------------------------------------------------
# ready: tall and still beside the staff, the left hand holds a palm full of cold air
STANCE = dict(hips=(1, -12, 0), hips_pos=(-.012, .0, -.030), spine=(1, -3, 0), chest=(1, -5, 0), neck=(3, 8, 0), head=(8, 12, 0), foot_L=(-.005, .12, 0, 0, 10), foot_R=(-.02, -.10, 0, 0, 30),
              sw=(-.345, .21, -.40, 0, 88, -90), stick=0.0, butt=(-.325, .25, 0), grip=0.0, lh=(.215, .27, -.23, 14, 8, -278), lw=1.0, open=.15, upperarm_L=(6, 0, -28), forearm_L=(30, 0, 0))


def moves():
    c = [Act('idle', 3.2, [(0, {}), (.30, dict(hips_pos=(-.022, .002, -.034), hips=(1, -11, 1), chest=(3, -6, -1), head=(11, 17, 1), lh=(.215, .275, -.215, 13, 12, -276), open=.35)),
                           (.55, dict(hips_pos=(-.024, .004, -.038), hips=(2, -11, 1.5), spine=(2, -3, -.5), chest=(4, -6, -1), head=(14, 14, 1), lh=(.218, .27, -.20, 15, 14, -276), open=.1)),
                           (.8, dict(hips_pos=(-.014, .002, -.032), chest=(1, -4, 0), head=(4, 6, -1), lh=(.215, .27, -.225, 14, 9, -278), open=.2))],
             base={**STANCE, 'stick': 1.0}, loop=True, breathe=(1.3, 2), noise=.25, overlap=.10, springs=springs(coat=dict(flutter=.03)))]
    # walk: the trunk glides level, the staff stands on the ground and he walks past it
    w = dict(foot_L=(0, 0, 0, 0, 5), foot_R=(0, 0, 0, 0, 8), hips=(3, 0, 0), spine=(2, 0, 0), chest=(1, 0, 0), neck=(2, 0, 0), head=(2, 0, 0), stick=1.0, open=.1)
    c.append(Act('walk', 29 / 30, [(0, dict(hips=(3, -7, -1), chest=(1, 7, 1), head=(3, -2, 0), hips_pos=(-.006, 0, -.050), sw=(-.31, .30, -.40, 0, 88, -90), butt=(-.35, .50, .0), lh=(.235, .15, -.30, 10, -20, -265))),
                                   (.12, dict(hips=(4, -5, 1), chest=(2, 5, 0), hips_pos=(.008, 0, -.062), sw=(-.31, .27, -.40, 0, 88, -90), butt=(-.35, .31, .0), lh=(.235, .16, -.30, 10, -18, -265)), 'linear'),
                                   (.33, dict(hips=(3, 1, 2), chest=(1, -1, -1), hips_pos=(.016, 0, -.026), sw=(-.31, .18, -.39, 0, 88, -90), butt=(-.35, -.02, .0), lh=(.24, .20, -.29, 12, -12, -265)), 'linear'),
                                   (.5, dict(hips=(3, 7, 1), chest=(1, -8, -1), head=(3, 3, 0), hips_pos=(.006, 0, -.050), sw=(-.315, .11, -.38, 0, 88, -90), butt=(-.36, -.28, .0), lh=(.24, .25, -.27, 14, -6, -265)), 'linear'),
                                   (.62, dict(hips=(4, 5, -1), chest=(2, -7, 0), hips_pos=(-.008, 0, -.062), sw=(-.32, .15, -.33, 0, 88, -90), butt=(-.37, -.14, .10), lh=(.24, .24, -.27, 14, -7, -265)), 'smooth'),
                                   (.83, dict(hips=(3, -2, -2), chest=(1, 1, 1), hips_pos=(-.016, 0, -.026), sw=(-.315, .27, -.34, 0, 88, -90), butt=(-.36, .46, .14), lh=(.235, .19, -.29, 12, -14, -265)), 'smooth')],
                 base={**STANCE, **w}, loop=True, gait=dict(stride=1.5, lift=.07, duty=.62, width=.9, heel=30, toe=14), overlap=.05,
                 springs=springs(coat=dict(gravity=.16, wind=(0, -.08, 0)), spread=.03)))
    # run: he leans into it as one straight line, staff carried upright in front like a processional cross, free hand trailing low and open
    rb = dict(hips=(15, 0, 0), spine=(6, 0, 0), chest=(4, 0, 0), neck=(-3, 0, 0), head=(-10, 0, 0), foot_L=(0, 0, 0, 0, 2), foot_R=(0, 0, 0, 0, 3), open=.7, stick=0.0, lw=1.0)
    c.append(Act('run', 18 / 30, [(0, dict(hips=(15, -10, -1), spine=(6, 4, 0), chest=(4, 12, 2), head=(-10, -4, 0), hips_pos=(-.006, .02, -.070), sw=(-.27, .34, -.17, -4, 58, -90), lh=(.34, -.20, -.36, 170, -34, -300))),
                                  (.13, dict(hips=(17, -6, 2), spine=(7, 2, 0), chest=(5, 7, 0), hips_pos=(.010, .025, -.110), sw=(-.27, .34, -.20, -5, 55, -90), lh=(.34, -.17, -.38, 168, -38, -300))),
                                  (.38, dict(hips=(14, 6, 1), spine=(5, -2, 0), chest=(4, -7, -1), hips_pos=(.005, .035, -.030), sw=(-.28, .30, -.13, -7, 62, -90), lh=(.35, -.06, -.36, 165, -44, -300))),
                                  (.5, dict(hips=(15, 10, 1), spine=(6, -4, 0), chest=(4, -13, -2), head=(-10, 4, 0), hips_pos=(.006, .02, -.070), sw=(-.285, .28, -.17, -8, 60, -90), lh=(.35, -.02, -.37, 162, -46, -300))),
                                  (.63, dict(hips=(17, 6, -2), spine=(7, -2, 0), chest=(5, -8, 0), hips_pos=(-.010, .025, -.110), sw=(-.28, .29, -.20, -7, 57, -90), lh=(.35, -.05, -.39, 164, -44, -300))),
                                  (.88, dict(hips=(14, -6, -1), spine=(5, 2, 0), chest=(4, 7, 1), hips_pos=(-.005, .035, -.030), sw=(-.27, .33, -.13, -5, 61, -90), lh=(.34, -.16, -.35, 168, -36, -300)))],
                 base={**STANCE, **rb}, loop=True, gait=dict(stride=3.6, lift=.22, duty=.30, width=.6, heel=58, toe=10), overlap=.03,
                 springs=springs(coat=dict(stiffness=80, damping=10, gravity=.30, inertia=.3, wind=(0, -.20, 0), flutter=.10, floor=.10), spread=.0, sleeveL=dict(stiffness=80, damping=8, gravity=.5, wind=(0, -.7, 0)), sleeveR=dict(stiffness=80, damping=8, gravity=.6, wind=(0, -.6, 0)))))
    return c


def combo():
    c = []
    ready = {**STANCE, 'lw': 1.0}
    # 1: the staff is thrust out; shoulder, arm, shaft and bell are one line, the open hand is its counterweight
    w1 = dict(hips=(-2, -30, 0), hips_pos=(-.02, -.09, -.07), spine=(-1, -12, 0), chest=(-3, -24, -3), neck=(0, 18, 0), head=(4, 42, 0), foot_L=(.0, .14, .03, 6, 6), foot_R=(-.03, -.16, 0, 0, 40), sw=(-.30, -.10, -.06, -3, 12, -90), lh=(.14, .40, .02, -8, 40, -90), open=.6)
    s1 = dict(hips=(8, 24, 0), hips_pos=(.02, .13, -.12), spine=(5, 10, 0), chest=(5, 28, 3), neck=(0, -14, 0), head=(-4, -32, 0), foot_L=(.02, .38, 0, 0, 12), foot_R=(-.03, -.20, 0, -26, 36), sw=(-.10, .60, .05, 0, 3, -90), lh=(.36, -.26, -.26, 160, -28, -90), open=1.0)
    c.append(Act('attack1', .4, [(0, {**mix(ready, w1, .45), 'sw': (-.32, .10, -.20, -2, 40, -90)}), (.17, w1, 'out'), (.25, {**w1, 'chest': (-4, -27, -3), 'sw': (-.30, -.13, -.05, -3, 11, -90)}, 'linear'), (.35, s1, 'in'), (.47, {**s1, 'hips_pos': (.02, .145, -.13), 'sw': (-.09, .62, .045, 0, 2, -90)}, 'out'),
                                 (.62, {**s1, 'sw': (-.10, .58, .03, 0, 5, -90)}, 'linear'), (.84, {**mix(s1, ready, .6), 'sw': (-.25, .36, -.20, 0, 56, -90)}, 'inout'), (1, ready, 'out')],
                 base=ready, overlap=.010, springs=FAST, events=strike('attack1', [cue(.30, 'skill.rimeshards.cast'), step(.42), vfx(.35, 'rimeshards', SW)])))
    # 2: the open left hand: from the staff behind him through both shoulders to the palm
    w2 = dict(hips=(-1, 22, 0), hips_pos=(.02, -.06, -.07), spine=(-1, 10, 0), chest=(-3, 26, 4), neck=(0, -12, 0), head=(4, -38, 0), foot_L=(.03, .14, 0, 0, 24), foot_R=(-.02, -.02, .04, 8, 14), sw=(-.20, .36, -.12, 4, 50, -90), lh=(.25, .08, -.02, -10, 62, -90), open=-.35)
    s2 = dict(hips=(7, -26, 0), hips_pos=(-.02, .12, -.12), spine=(4, -12, 0), chest=(4, -32, -4), neck=(0, 16, 0), head=(-4, 40, 0), foot_L=(.02, .36, 0, 0, 2), foot_R=(-.03, -.20, 0, -26, 40), sw=(-.42, -.12, -.12, 178, 44, 90), lh=(.03, .74, .08, 0, 62, -90), open=1.0)
    c.append(Act('attack2', .39, [(0, {**mix(s1, w2, .5), 'sw': (-.16, .46, -.05, 2, 28, -90), 'lh': (.34, -.06, -.16, 100, 20, -90)}), (.16, w2, 'out'), (.23, {**w2, 'chest': (-4, 29, 4)}, 'linear'), (.333, s2, 'in'), (.46, {**s2, 'hips_pos': (-.02, .135, -.13), 'lh': (.03, .76, .085, 0, 60, -90)}, 'out'),
                                  (.62, {**s2, 'lh': (.03, .72, .06, 0, 56, -90)}, 'linear'), (.84, {**mix(s2, ready, .6), 'sw': (-.36, .12, -.32, -30, 72, -90), 'lh': (.14, .44, -.10, 6, 34, -200)}, 'inout'), (1, ready, 'out')],
                 base=ready, overlap=.010, springs=FAST, events=strike('attack2', [cue(.28, 'skill.rimeshards.cast', SL), step(.42), vfx(.333, 'rimeshards', SL)])))
    # 3: lifted over the crown with both hands and laid on the target like a judgement
    w3 = dict(hips=(-7, -12, 0), hips_pos=(-.01, -.09, .0), spine=(-7, -6, 0), chest=(-11, -10, 0), neck=(4, 8, 0), head=(8, 18, 0), foot_L=(.0, .20, .14, 14, 6), foot_R=(-.03, -.16, 0, -14, 36), sw=(-.10, .20, .36, 0, 116, -90), grip=1.0)
    s3 = dict(hips=(17, 10, 0), hips_pos=(.01, .20, -.22), spine=(9, 6, 0), chest=(9, 14, 0), neck=(-6, -6, 0), head=(-14, -18, 0), foot_L=(.03, .56, 0, 0, 8), foot_R=(-.04, -.30, 0, -44, 32), sw=(-.10, .56, -.02, 0, 1, -90), grip=1.0)
    c.append(Act('attack3', .55, [(0, {**held(ready, w3, .4), 'sw': (-.20, .34, -.05, 0, 84, -90), 'grip': .6}), (.18, w3, 'out'), (.27, {**w3, 'chest': (-14, -12, 0), 'hips_pos': (-.01, -.10, .01), 'sw': (-.10, .17, .38, 0, 124, -90)}, 'linear'), (.364, s3, 'in'), (.46, {**s3, 'hips_pos': (.01, .22, -.235), 'sw': (-.10, .57, -.035, 0, -2, -90)}, 'out'),
                                  (.64, {**s3, 'sw': (-.10, .55, -.03, 0, 0, -90)}, 'linear'), (.85, {**held(s3, ready, .6), 'sw': (-.24, .36, -.25, 0, 54, -90), 'grip': .25}, 'inout'), (1, ready, 'out')],
                 base=ready, overlap=.012, springs=FAST, events=strike('attack3', [cue(.32, 'skill.rimeshards.cast'), step(.37), vfx(.364, 'rimeshards', SW)])))
    return c


def skills():
    c = []
    ready = {**STANCE, 'lw': 1.0}
    # core: the staff levelled over the shoulder like a harpoon, the open hand beside it shows the way
    w = dict(hips=(-4, -32, 0), hips_pos=(-.03, -.12, -.09), spine=(-3, -14, 0), chest=(-6, -28, -4), neck=(0, 20, 0), head=(6, 50, 0), foot_L=(.0, .20, .05, 8, 4), foot_R=(-.03, -.20, 0, 0, 44), sw=(-.34, -.16, .16, -4, 6, -90), lh=(.02, .46, .00, -6, 24, -90), open=-.2)
    s = dict(hips=(12, 6, 0), hips_pos=(.02, .20, -.20), spine=(7, 4, 0), chest=(7, 10, 0), neck=(-3, -4, 0), head=(-9, -14, 0), foot_L=(.03, .54, 0, 0, 8), foot_R=(-.04, -.30, 0, -42, 34), sw=(-.24, .46, .17, 1, 0, -90), lh=(.15, .69, .05, 0, 40, -90), open=1.0)
    c.append(Act('core', .6, [(0, {**mix(ready, w, .4), 'sw': (-.33, .12, -.10, -2, 46, -90)}), (.20, w, 'out'), (.31, {**w, 'chest': (-7, -31, -4), 'hips_pos': (-.03, -.13, -.10), 'sw': (-.34, -.20, .17, -4, 5, -90)}, 'linear'), (.40, s, 'in'), (.49, {**s, 'hips_pos': (.02, .225, -.215), 'sw': (-.24, .48, .165, 1, -1, -90)}, 'out'),
                              (.68, {**s, 'sw': (-.24, .45, .15, 1, 2, -90)}, 'linear'), (.86, {**mix(s, ready, .6), 'sw': (-.30, .30, -.18, 0, 58, -90)}, 'inout'), (1, ready, 'out')],
                 base=ready, overlap=.012, springs=FAST, events=strike('core', [cue(.02, 'skill.hollowstar.cast', SL), step(.41), vfx(.40, 'hollowstar', SW)])))
    # tactical: the hand of winter. Raised as a claw, laid flat over the target while the staff strikes the ground, then closed
    w = dict(hips=(-5, 14, 0), hips_pos=(.0, -.06, -.02), spine=(-5, 8, 0), chest=(-8, 18, -4), neck=(0, -8, 0), head=(-4, -24, 0), foot_L=(.02, .16, .06, 8, 8), foot_R=(-.04, -.12, 0, 0, 34), sw=(-.34, .28, -.14, 0, 86, -90), lh=(.20, .06, .44, 20, 64, -90), open=-.25)
    s = dict(hips=(10, -16, 0), hips_pos=(-.01, .10, -.15), spine=(7, -8, 0), chest=(8, -24, -2), neck=(-2, 12, 0), head=(-4, 30, 0), foot_L=(.03, .40, 0, 0, 4), foot_R=(-.05, -.18, 0, -22, 38), sw=(-.40, .20, -.37, 0, 82, -90), lh=(.05, .76, .06, 0, 6, -90), open=1.0, stick=1.0, butt=(-.46, .24, 0))
    g = {**s, 'chest': (3, -18, -2), 'lh': (.08, .50, .16, 0, 26, -90), 'open': -1.0}
    c.append(Act('tactical', .56, [(0, {**held(ready, w, .45), 'butt': (-.46, .24, .08)}), (.21, w, 'out'), (.33, {**w, 'chest': (-10, 21, -4), 'lh': (.20, .03, .47, 20, 70, -90)}, 'linear'), (.429, s, 'in'), (.52, {**s, 'hips_pos': (-.01, .11, -.165), 'lh': (.05, .77, .04, 0, 0, -90)}, 'out'),
                                   (.61, {**s, 'open': .2}, 'linear'), (.72, g, 'inout'), (.82, g, 'linear'), (1, {**ready, 'stick': 1.0}, 'inout')],
                 base={**ready, 'butt': (-.46, .24, 0)}, overlap=.012, springs=FAST, events=strike('tactical', [cue(.02, 'skill.wintersgrasp.cast', SL), step(.43), vfx(.429, 'wintersgrasp')])))
    # guard: feet together, staff upright before him, the left hand draws the shroud across from the right shoulder to the left
    w = dict(hips=(1, -8, 0), hips_pos=(0, -.01, -.02), spine=(2, -6, 0), chest=(4, -12, 0), neck=(4, 6, 0), head=(14, 10, 0), foot_L=(-.01, .06, 0, 0, 10), foot_R=(-.0, -.06, 0, 0, 22), sw=(-.20, .34, -.26, 0, 90, -90), lh=(-.13, .30, .02, -70, 30, -160), open=.1)
    s = dict(hips=(-2, 4, 0), hips_pos=(0, .0, -.06), spine=(-2, 4, 0), chest=(-7, 8, 0), neck=(-2, -2, 0), head=(-6, -4, 0), foot_L=(.02, .08, 0, 0, 16), foot_R=(-.02, -.08, 0, 0, 26), sw=(-.20, .36, -.37, 0, 89, -90), lh=(.46, .26, .02, 48, 40, -70), open=1.0, stick=1.0, butt=(-.22, .40, 0))
    c.append(Act('guard', .38, [(0, {**mix(ready, w, .6), 'butt': (-.22, .40, .05)}), (.17, w, 'out'), (.316, s, 'in'), (.45, {**s, 'chest': (-9, 9, 0), 'lh': (.48, .24, .03, 52, 42, -70)}, 'out'), (.72, s, 'inout'), (1, {**mix(s, ready, .75), 'stick': 1.0}, 'inout')],
                 base={**ready, 'butt': (-.22, .40, 0)}, overlap=.008, springs=SPR, events=strike('guard', [cue(.0, 'skill.shroudoffrost.cast', SC), cue(.316, 'skill.shroudoffrost.impact', SG), vfx(.316, 'shroudoffrost')])))
    # ultimate: he grows. Staff straight up at arm's length, all light drawn to the bell, then the whole line falls on the target
    lo = dict(hips=(6, -8, 0), hips_pos=(0, -.02, -.14), spine=(8, -4, 0), chest=(8, -8, 0), neck=(4, 4, 0), head=(16, 10, 0), foot_L=(.0, .10, 0, 0, 12), foot_R=(-.03, -.12, 0, 0, 32), sw=(-.14, .34, -.30, 0, 88, -90), grip=1.0)
    hi = dict(hips=(-4, -6, 0), hips_pos=(0, .0, .035), spine=(-6, -3, 0), chest=(-10, -4, 0), neck=(-6, 2, 0), head=(-20, 6, 0), foot_L=(.0, .08, .0, -20, 12), foot_R=(-.02, -.08, 0, -24, 28), sw=(-.10, .16, .50, 0, 91, -90), grip=0.0, lh=(.40, .04, .44, 50, 62, -80), open=1.0)
    st = dict(hips=(18, 12, 0), hips_pos=(.02, .24, -.28), spine=(10, 6, 0), chest=(9, 18, 0), neck=(-6, -8, 0), head=(-16, -22, 0), foot_L=(.04, .64, 0, 0, 8), foot_R=(-.05, -.36, 0, -50, 32), sw=(-.12, .60, .04, 0, -2, -90), grip=0.0, lh=(.44, -.28, .06, 146, 8, -90), open=1.0)
    c.append(Act('ultimate', 1.05, [(0, {**held(ready, lo, .4), 'grip': .2}), (.13, lo, 'inout'), (.20, {**held({**ready, **lo}, hi, .4), 'grip': 0.0}), (.30, hi, 'inout'), (.41, {**hi, 'hips_pos': (0, -.02, .045), 'chest': (-13, -5, 0), 'sw': (-.10, .13, .52, 0, 97, -90)}, 'linear'), (.476, st, 'in'), (.54, {**st, 'hips_pos': (.02, .265, -.30), 'sw': (-.12, .61, .02, 0, -5, -90)}, 'out'),
                                    (.70, {**st, 'sw': (-.12, .59, .03, 0, -3, -90)}, 'linear'), (.87, {**held(st, ready, .6), 'sw': (-.26, .36, -.20, 0, 58, -90)}, 'inout'), (1, ready, 'inout')],
                 base=ready, overlap=.015, noise=.2, springs=FAST, events=strike('ultimate', [cue(.02, 'skill.starlesswinter.cast', SC), cue(.476, 'skill.starlesswinter.impact', SG), step(.47), vfx(.476, 'starlesswinter')])))
    return c


def body():
    c = []
    ready = {**STANCE, 'lw': 1.0}
    # evade: he falls forward and is carried by it, a dark arrow with the pale star at its point
    d = dict(hips=(42, -14, 0), hips_pos=(0, .12, -.34), spine=(9, -6, 0), chest=(6, -8, 0), neck=(-14, 6, 0), head=(-20, 14, 0), foot_L=(.03, .52, 0, 0, 0), foot_R=(-.03, -.66, .06, -64, 8), sw=(-.30, .06, -.36, -160, 14, 90), lh=(.30, -.26, -.36, 176, -8, -270), open=1.0)   # the star trails beside the cloak, not through it
    c.append(Act('evade', .35, [(0, {**mix(ready, d, .5), 'sw': (-.33, .16, -.38, -60, 40, 0)}), (.2, d, 'out'), (.55, {**d, 'hips_pos': (0, .15, -.37), 'foot_L': (.03, .46, .03, 6, 0), 'foot_R': (-.03, -.60, .11, -66, 8)}), (.8, {**d, 'hips': (28, -10, 0), 'hips_pos': (0, .06, -.24), 'foot_L': (.03, .34, 0, 0, 4), 'foot_R': (-.03, -.36, .03, -46, 14), 'sw': (-.33, .06, -.36, -162, 30, 90)}, 'inout'),
                                (1, {**mix(d, ready, .7), 'sw': (-.33, .16, -.38, -70, 62, -40)}, 'out')],
                 base=ready, overlap=.008, springs=springs(coat=dict(stiffness=150, damping=13, gravity=.25, inertia=.12, wind=(0, -2.0, 0), flutter=.15, floor=.10), spread=.12, sleeveL=dict(stiffness=120, damping=10, gravity=.3, wind=(0, -1.6, 0)), sleeveR=dict(stiffness=120, damping=10, gravity=.3, wind=(0, -1.6, 0))),
                 events=[cue(.0, 'hero.evade', SC), vfx(.05, 'evade'), step(.8)]))
    c.append(Act('hit', .3, [(0, {'hips_pos': (0, -.02, -.04), 'chest': (0, 0, 2)}), (.22, dict(hips=(-6, 2, 0), hips_pos=(.02, -.11, -.08), spine=(-8, 6, 4), chest=(-14, 14, 8), neck=(-6, 4, 4), head=(-16, 14, 8), foot_R=(-.03, -.24, 0, 0, 36), sw=(-.36, .26, -.32, -6, 76, -90), lh=(.24, .28, .10, -30, 56, -120), open=.8), 'out3'),
                             (.48, dict(hips=(3, -4, 0), hips_pos=(.012, -.07, -.09), spine=(4, 2, 2), chest=(6, 2, 4), head=(12, 8, 4), foot_R=(-.03, -.22, 0, 0, 36), sw=(-.32, .27, -.38, -2, 84, -90), lh=(.18, .28, -.04, -10, 40, -140), open=.2), 'inout'), (1, {}, 'inout')],
                 base=ready, overlap=.015, springs=FAST, events=[cue(.0, 'hero.hurt', SC)]))
    # stunned: both hands on the staff, the crown sinks
    z = dict(hips=(8, 2, 0), hips_pos=(-.02, -.03, -.13), spine=(12, 0, 0), chest=(14, 0, 0), neck=(14, 0, 0), head=(26, 0, 0), foot_L=(.02, .14, 0, 0, 18), foot_R=(-.05, -.12, 0, 0, 36), sw=(-.10, .32, -.16, 0, 86, -90), stick=1.0, butt=(-.12, .46, 0), grip=1.0)
    c.append(Act('stun', 1.4, [(0, dict(hips_pos=(.015, -.03, -.13), chest=(14, 4, 5), head=(26, 6, 8))), (.25, dict(hips_pos=(-.02, .0, -.15), chest=(18, 0, 0), head=(30, 0, 0))), (.5, dict(hips_pos=(-.055, -.03, -.13), chest=(14, -4, -5), head=(24, -6, -8))), (.75, dict(hips_pos=(-.02, -.055, -.115), chest=(10, 0, 0), head=(20, 0, 0)))],
                 base={**ready, **z}, loop=True, overlap=.10, springs=SPR))
    # death: the knees go, he sinks along the staff and bows until the crown stands on the ground
    kn = dict(hips=(4, -4, 0), hips_pos=(.0, -.02, -.50), spine=(8, 0, 0), chest=(8, -2, 0), neck=(8, 0, 0), head=(20, 4, 0), foot_L=(.03, -.30, .04, -62, 10), foot_R=(-.03, -.36, .04, -62, 14), sw=(-.24, .34, -.02, 0, 84, -90), lh=(.24, .26, -.34, 10, -30, -90), open=.4)
    dn = dict(hips=(52, -6, 4), hips_pos=(.02, -.10, -.58), spine=(24, -2, 4), chest=(18, -4, 6), neck=(4, 0, 0), head=(6, 14, 6), foot_L=(.05, -.42, .02, -76, 12), foot_R=(-.05, -.46, .02, -76, 18), sw=(-.34, .34, -.16, 24, 4, -60), lh=(.20, .46, -.14, 10, -8, -90), open=.6)
    c.append(Act('death', .75, [(0, {'chest': (0, -2, 0)}), (.14, dict(hips=(-7, 0, 0), hips_pos=(.0, -.08, -.05), spine=(-8, 4, 2), chest=(-14, 8, 4), neck=(-8, 0, 0), head=(-20, 6, 4), foot_R=(-.03, -.18, 0, 0, 34), sw=(-.32, .28, -.34, 0, 82, -90), lh=(.30, .20, .02, 30, 60, -80), open=1.0), 'out3'),
                                (.26, dict(hips=(0, -2, 0), hips_pos=(.0, -.05, -.14), spine=(0, 2, 0), chest=(0, 2, 0), head=(4, 4, 0), sw=(-.29, .30, -.28, 0, 85, -90), lh=(.27, .23, -.16, 20, 15, -85), open=.7), 'inout'), (.48, kn, 'in'), (.56, {**kn, 'hips_pos': (0, -.01, -.485), 'chest': (14, -2, 0), 'head': (28, 4, 0)}, 'out'),
                                (.80, dn, 'in'), (.88, {**dn, 'hips_pos': (.02, -.10, -.565), 'chest': (15, -4, 6)}, 'out'), (1, dn, 'inout')],
                 base=ready, overlap=0, springs=springs(coat=dict(stiffness=95, damping=13, gravity=.30, inertia=.5, floor=.09), spread=.12), events=[cue(.0, 'hero.death', SC), vfx(.0, 'herodeath'), step(.47)]))
    # spawn: kneeling frozen at the staff, then he stands up out of the ice
    k = dict(hips=(6, 0, 0), hips_pos=(0, .0, -.44), spine=(14, 0, 0), chest=(16, 0, 0), neck=(10, 0, 0), head=(26, 0, 0), foot_L=(.03, .28, 0, 0, 10), foot_R=(-.02, -.38, .05, -58, 8), sw=(-.06, .40, .20, 0, 88, -90), stick=1.0, butt=(-.10, .56, 0), grip=1.0)
    c.append(Act('spawn', .9, [(0, k), (.24, {**k, 'chest': (18, 0, 0), 'head': (22, 0, 0)}, 'inout'), (.72, dict(hips=(0, -8, 0), hips_pos=(0, .02, -.01), spine=(-3, 0, 0), chest=(-7, -2, 0), neck=(-2, 4, 0), head=(-8, 8, 0), foot_L=(.0, .14, 0, 0, 10), foot_R=(-.02, -.12, .0, -8, 30), sw=(-.24, .32, -.24, 0, 88, -90), grip=.2, stick=.6, butt=(-.28, .42, 0)), 'inout'), (1, {'stick': 1.0}, 'inout')],
                 base=ready, overlap=.02, springs=SPR, events=[cue(.0, 'hero.respawn', SG), vfx(.0, 'gravespawn'), step(.66)]))
    return c


def clips():
    return moves() + combo() + skills() + body()


def write_all(arm, cl):
    R = A.Rig(arm)
    rep = {}
    for c in cl:
        A.write(arm, c, solve(R, c, rep))
    A.rest(arm)
    for n, r in rep.items():
        log(f'{n:9s}', r)
    return cl
