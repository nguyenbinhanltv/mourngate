"""Vectorised numpy noise. P is (n,3) in metres; scale = features per metre."""
import numpy as np

_G = np.array([[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
               [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]], np.float64)


def _hash(i, j, k, seed):
    h = (i.astype(np.uint64) * np.uint64(374761393) + j.astype(np.uint64) * np.uint64(668265263)
         + k.astype(np.uint64) * np.uint64(2147483629) + np.uint64((seed * 1274126177) & 0xffffffff))
    h = (h ^ (h >> np.uint64(13))) * np.uint64(1274126177)
    h = (h ^ (h >> np.uint64(16))) * np.uint64(2246822519)
    return h ^ (h >> np.uint64(15))


def perlin(P, seed=0):
    P = np.asarray(P, np.float64)
    f0 = np.floor(P)
    I = f0.astype(np.int64)
    F = P - f0
    U = F * F * F * (F * (F * 6 - 15) + 10)
    out = np.zeros(len(P))
    for c in range(8):
        d = np.array([c & 1, (c >> 1) & 1, (c >> 2) & 1])
        g = _G[(_hash(I[:, 0] + d[0], I[:, 1] + d[1], I[:, 2] + d[2], seed) % np.uint64(12)).astype(np.int64)]
        w = np.prod(np.where(d, U, 1 - U), axis=1)
        out += w * np.einsum('ij,ij->i', g, F - d)
    return out  # about -1..1


def fbm(P, scale=4.0, octaves=4, seed=0, gain=0.5, kind='fbm'):
    """kind: 'fbm' (-1..1), 'ridged' (0..1, sharp crests), 'billow' (0..1, puffy)."""
    P = np.asarray(P, np.float64) * scale
    a, s, tot = 1.0, np.zeros(len(P)), 0.0
    for o in range(octaves):
        n = perlin(P + 17.3 * o, seed + o * 101)
        if kind == 'ridged':
            n = (1 - np.minimum(np.abs(n) * 1.6, 1)) ** 2
        elif kind == 'billow':
            n = np.minimum(np.abs(n) * 1.6, 1)
        s += a * n
        tot += a
        a *= gain
        P = P * 2.03
    return s / tot


def cells(P, scale=6.0, seed=0, jitter=0.9):
    """Voronoi: returns F1, F2 (in cell units) and a random 0..1 id per cell."""
    P = np.asarray(P, np.float64) * scale
    I = np.floor(P).astype(np.int64)
    F = P - I
    f1 = np.full(len(P), 9.0); f2 = f1.copy(); cid = np.zeros(len(P))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                a, b, c = I[:, 0] + dx, I[:, 1] + dy, I[:, 2] + dz
                h = _hash(a, b, c, seed)
                r = np.stack([(h & np.uint64(1023)), (h >> np.uint64(10)) & np.uint64(1023), (h >> np.uint64(20)) & np.uint64(1023)], 1).astype(np.float64) / 1023
                q = np.array([dx, dy, dz]) + 0.5 + (r - 0.5) * jitter - F
                d = np.sqrt((q * q).sum(1))
                near = d < f1
                f2 = np.where(near, f1, np.minimum(f2, d))
                cid = np.where(near, r[:, 0], cid)
                f1 = np.minimum(f1, d)
    return f1, f2, cid
