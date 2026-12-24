"""Props kit: wax, bone, bark, earth and clay."""
from props_lib import *  # noqa: F401, F403


@piece('urn', 'organic', 6)
def urn(k):
    prof = [(.10, 0), (.125, .012), (.12, .04), (.105, .06), (.17, .14), (.222, .27), (.228, .33), (.205, .41), (.13, .475), (.105, .50), (.103, .535)]
    body = S.lathe('body', prof, 56, .006, 3, mat=m.clay)
    K.remesh(body, .006)
    K.displace(body, .004, 5, 3, 4, vector=True)
    for z, w in ((.20, .006), (.375, .007)):                                 # thumbed ridges
        S.deform(body, lambda p, n, z=z, w=w: p + n * (np.exp(-((p[:, 2] - z) / .011) ** 2) * w * (1 + .5 * np.sin(np.arctan2(p[:, 1], p[:, 0]) * 26)))[:, None])
    K.chip(body, 14, (.012, .035), .4, 6)
    crack = [S.tube('cr', [(.23 * math.cos(a), .23 * math.sin(a), z) for a, z in zip(np.linspace(-2.0, -1.2, 6), (.42, .36, .37, .29, .27, .19))], .0055, seg=4, sub=30)]
    K.displace(crack[0], .012, 14, 2, 5, vector=True)
    K.boolean(body, crack)
    k.add('body', body, 620)
    # cloth lid tied down with cord and sealed with wax
    lid = S.lathe('lid', [(.128, .50), (.15, .515), (.148, .55), (.12, .585), (.06, .60), (.002, .603)], 40, .008, 5, mat=m.linen_dk)
    K.remesh(lid, .005)
    K.displace(lid, .007, 16, 3, 7, 'ridged', stretch=(1, 1, .25))
    k.add('lid', lid, 260)
    k.add('cord', [S.rope('cord', [(math.cos(a) * (.128 + .002 * i), math.sin(a) * (.128 + .002 * i), .515 + i * .013) for a in np.linspace(0, 6.3, 18)], .0095, mat=m.rope) for i in range(2)], 240, sharp=None)
    c = Candles(k)
    c.pool((0, 0, .592), .085, 3, h=.022)
    c.wax.append(S.wax_drips('d', [(math.cos(a) * .10, math.sin(a) * .10, .592) for a in (0.3, 1.4, 2.2, 3.6, 4.4, 5.3)], (.07, .22), (.009, .016), 4))
    c.finish(tris=260, vx=.005)
    k.add('nail', S.nail('n', (.012, 0, .652), (-.1, .05, -1), .13, .026, seed=2, mat=m.iron), 60)
