"""A modelled fist, laid round the handle it holds.

`S.hand` closes its fingers in the air: the handle ran through the palm and the thumb stood out beside it like a horn. Here the baked
hand is bent, not modelled again, so its maps stay as they are. Every finger and the thumb is a line with a radius; each phalanx turns
until it lies against the handle, the fingers from the front and the thumb from the heel of the hand, and the skin follows its line.
What is still inside the handle afterwards is pressed flat on it, as a palm is.

Hand space: x from the wrist to the knuckles, y out of the palm, z towards the thumb. The handle crosses the palm from the root of the
index finger to the heel below the little one, `tilt` degrees from straight across: the more, the less the wrist has to bend for a
weapon that points ahead.
"""
import math

import numpy as np

from mg import scene as S
from mg.util import co, get_attr, set_co, smoothstep, smooth_field, unit

N = 40                                                                   # samples of a line


class Handle:
    """x, y: middle of the handle in hand space at the height of the middle of the palm. radius: what the fingers close on."""

    def __init__(self, x, y, tilt, radius):
        self.at, self.radius = np.array([x, y, 0.0]), radius
        self.dir = np.array([math.sin(math.radians(tilt)), 0.0, math.cos(math.radians(tilt))])

    def socket(self, hand):
        """For R.sockets: the weapon sits with its grip point in the middle of the fist, the edge the way the fingers point."""
        F = np.stack([hand['d'], hand['n'], hand['s']])
        return dict(loc=hand['w'] + self.at @ F, along=self.dir @ F, edge=hand['d'])


def _round(p, lengths, radii, axis, out, turn, lift=0.0):
    """Joints of a finger that starts at p and lays one phalanx after the other against the handle. out: in which plane it bends, with y.
    turn +1: over the front of the handle and back, -1: from the heel over the far side."""
    m = np.cross(out, (0, 1, 0))
    c = axis.at + axis.dir * (((p - axis.at) @ m) / (axis.dir @ m))       # where the handle goes through that plane
    k = math.sqrt(1 - (out @ axis.dir) ** 2)                              # the cut is an ellipse: make it a circle
    q, pts = np.array([(p - c) @ out * k, p[1] - c[1]]), [p]
    for j, ln in enumerate(lengths):
        rho, D = axis.radius + (radii[j] + radii[j + 1]) / 2 + lift * j, np.linalg.norm(q)
        a = -turn * math.asin(min(1.0, rho / D))
        t = -q / D
        t = np.array([t[0] * math.cos(a) - t[1] * math.sin(a), t[0] * math.sin(a) + t[1] * math.cos(a)])
        q = q + t * ln / math.hypot(t[0] / k, t[1])
        pts.append(c + out * q[0] / k + np.array([0, q[1], 0]))
    return np.array(pts)


def _frames(path, first=None):
    T = unit(np.gradient(path, axis=0))
    F = np.empty((len(T), 3, 3))
    b = np.cross(T[0], (0.0, 1.0, .01)) if first is None else first
    for i, t in enumerate(T):
        b = unit(b - t * (b @ t))
        F[i] = np.stack([t, b, np.cross(t, b)])
    return F


def _turn(a, b, v):
    """v turned the shortest way that turns a into b."""
    x, c = np.cross(a, b), a @ b
    return v * c + np.cross(x, v) + x * (x @ v) / (1 + c)


def close(lo, part, hand, axis, thumb=.9, fat=1.25, share=1.0):
    """Bends the fist of `part` round the handle. hand: S.hand_lines(...) with what the part was modelled with. thumb, fat: its length and its
    thickness against the modelled one, which is long and thin. share below 1: a hand that stays open and only comes that far
    towards the handle, its fingers a little less. Returns (vertices, how far each belongs to the fingers)."""
    names = [m['name'] for m in __import__('json').loads(lo['mg_parts'])]
    P = co(lo)
    ix = np.nonzero(get_attr(lo, 'mg_part').astype(int).ravel() == names.index(part))[0]
    F = np.stack([hand['d'], hand['n'], hand['s']], 1)
    p = (P[ix] - hand['w']) @ F
    to = lambda q: (np.asarray(q) - hand['w']) @ F
    lines = []                                                           # (middle line as modelled, as it shall be, radii, thickness)
    for q, r in hand['fingers']:
        q = to(q)
        new = _round(q[0], np.linalg.norm(np.diff(q, axis=0), axis=1), r, axis, unit((q[1] - q[0]) * (1, 0, 1)), 1)
        new = q + (new - q) * (share if share == 1 else share * .65)
        lines.append((q, new, r, 1.0))
    q, r = hand['thumb']
    q = to(q)
    fat = 1 + (fat - 1) * share
    L = np.linalg.norm(np.diff(q, axis=0), axis=1).sum() * thumb
    rr = np.interp([0, .42, .74, 1], [0, .5, 1], r) * fat
    new = _round(q[0], L * np.array([.42, .32, .26]), rr, axis, np.array([1.0, 0, 0]), -1)
    if share < 1:
        new = S.spline(q, N) * (1 - share) + S.spline(new, N) * share
    lines.append((q, new, r, fat))

    k = np.linalg.norm(hand['palm'][0][2] - hand['palm'][0][0]) / .54      # size of the hand
    half, flat = np.array(hand['palm'][1])[1:].T
    u = np.clip((p[:, 0] / k - .2) / .26, 0, 1)
    far = np.maximum(p[:, 0] / k - .46, 0) * k
    E = [np.sqrt((p[:, 2] / np.interp(u, [0, 1], half)) ** 2 + (p[:, 1] / np.interp(u, [0, 1], flat)) ** 2 + (far / flat[1]) ** 2)]
    M = [p]
    for old, new, r, thick in lines:
        a = S.spline(np.column_stack([old, np.interp(np.linspace(0, 1, len(old)), np.linspace(0, 1, len(r)), r)]), N)
        b = S.spline(new, N)
        d = np.linalg.norm(p[:, None] - a[None, :, :3], axis=2)
        i = d.argmin(1)
        A = _frames(a[:, :3])
        B = _frames(b, _turn(A[0, 0], unit(np.gradient(b, axis=0))[0], A[0, 1]))
        # between two samples, so the skin does not step
        t = np.clip(np.sum((p - a[i, :3]) * A[i, 0], 1) / (np.linalg.norm(a[1, :3] - a[0, :3]) + 1e-9), -.5, .5)
        j = np.clip(i + np.sign(t).astype(int), 0, N - 1)
        t = np.abs(t)[:, None]
        go = lambda i: b[i] + np.einsum('nij,ni->nj', B[i], np.einsum('nij,nj->ni', A[i], p - a[i, :3]) * (1, thick, thick))
        M.append(go(i) * (1 - t) + go(j) * t)
        E.append(d[np.arange(len(p)), i] / a[i, 3])
    E = np.maximum(np.stack(E, 1), .05)
    W = (E.min(1, keepdims=True) / E) ** 7
    W /= W.sum(1, keepdims=True)
    out = np.einsum('nk,knj->nj', W, np.stack(M))
    # pressed on the handle
    v = out - axis.at
    al = v @ axis.dir
    rad = v - np.outer(al, axis.dir)
    R = np.linalg.norm(rad, axis=1)
    rim = .006
    want = np.where(R < axis.radius + rim, axis.radius + rim * np.clip(R / (axis.radius + rim), 0, 1) ** 4, R)
    near = smoothstep(.34 * k, .26 * k, np.abs(al)) * (share == 1)
    out += rad / np.maximum(R, 1e-6)[:, None] * ((want - R) * near)[:, None]
    P[ix] = hand['w'] + out @ F.T
    set_co(lo, P)
    return ix, W[:, 1:5].sum(1) * smoothstep(.40 * k, .50 * k, p[:, 0]) * smoothstep(.45, .15, W[:, 5])      # the thumb stays with the hand


def weigh(lo, ix, w, s):
    """The fingers follow their own bone: bone distance alone gave them half to the hand, so an opening fist opened half."""
    of, to = lo.vertex_groups['hand' + s], lo.vertex_groups['fingers' + s]
    for i, k in zip(ix, w):
        has = {g.group: g.weight for g in lo.data.vertices[int(i)].groups}
        both = has.get(of.index, 0) + has.get(to.index, 0)
        of.add([int(i)], float(both * (1 - k)), 'REPLACE')
        to.add([int(i)], float(both * k), 'REPLACE')
