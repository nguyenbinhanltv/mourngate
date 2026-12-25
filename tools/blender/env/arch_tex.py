"""Cuts all height fields and packs them into the atlases of arch.glb.

python3.13 arch_tex.py [name ...]     sculpt these regions (default: all that are missing), cached in artifacts/art/arch/tex
python3.13 arch_tex.py --pack         write the atlas pictures and regions.json
Runs in Blender's own interpreter (numpy, OpenImageIO) without starting Blender; arch.mjs calls it.
"""
import json
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np

import arch_floors as A
import arch_hf as hf
import arch_masonry as M

ROOT = pathlib.Path(__file__).resolve().parents[3]
WORK = ROOT / 'artifacts/art/arch'
TEX = WORK / 'tex'

FLOOR = {
    **{f'floor_tile_{c}': ((lambda i=i: A.tiles(i)), (i * 2, 0)) for i, c in enumerate('abcd')},
    **{f'floor_slab_{c}': ((lambda i=i: A.slabs(i)), (i * 2, 2)) for i, c in enumerate('abcd')},
    **{f'floor_cobble_{c}': ((lambda i=i: A.cobbles(i)), (i * 2, 4)) for i, c in enumerate('ab')},
    'floor_medallion': (A.medallion, (4, 4)),
    'floor_border': (A.border, (0, 6)),
    'floor_border_corner': (A.corner, (2, 6)),
    'floor_tomb': (A.tomb, (0, 6.55)),
    'floor_grate': (A.grate, (2.75, 6)),
}
# x, y in metres from the lower left corner of the 8 x 8 m sheet
LONG = [('drum0', .72, lambda: M.drum(0)), ('drum1', .72, lambda: M.drum(1)), ('roll', .30, lambda: M.run(4, .30, 0)), ('cope', .50, lambda: M.run(4, .50, 1, 1.1, base='#6a685b', stain=.6, relief=.75)),
        ('nailhead', .17, M.nailhead), ('band', .22, lambda: M.run(4, .22, 2, 2.0)), ('bronze', .30, M.bronze)]
YARD = {'arena_center': (M.center, (0, 0))}
_y = 0.0
for _n, _h, _f in LONG:
    YARD[_n] = (_f, (4, _y))
    _y += _h + .02
for _k in (0, 1):
    YARD[f'tread{_k}'] = ((lambda k=_k: M.tread(k)), (4 + 2 * _k, _y))
    YARD[f'riser{_k}'] = ((lambda k=_k: M.tread(k, True)), (4 + 2 * _k, _y + .34))
    YARD[f'plank{_k}'] = ((lambda k=_k: M.plank(k)), (4 + 2 * _k, _y + .53))
    YARD[f'iron{_k}'] = ((lambda k=_k: M.iron(2, .1, k)), (4 + 2 * _k, _y + .81))
for _k in range(12):
    YARD[f'slab{_k}'] = ((lambda k=_k: M.slab(k)), ((_k % 6) * 1.32, 4 + _k // 6 * .97))
SIZES = dict(A=(1.15, .44), B=(.85, .42), C=(.62, .42), D=(.42, .42))
_n = 0
for _y, _row in ((5.94, 'AAABBBBB'), (6.41, 'CCCCCCDDDDBBD')):
    _x = 0.0
    for _c in _row:
        _w, _h = SIZES[_c]
        YARD[f'block{_c}{sum(1 for q in YARD if q.startswith("block" + _c))}'] = ((lambda w=_w, h=_h, k=_n: M.block(w, h, k)), (_x, _y))
        _x += _w + 2 * M.G + .006
        _n += 1
YARD.update(rubble=(M.rubble, (0, 6.86)), fracture=(M.fracture, (1.16, 6.86)), dark=(M.dark, (2.32, 6.86)), plank2=(lambda: M.plank(2), (4.62, 6.86)), plank3=(lambda: M.plank(3), (4.62, 7.14)),
            plate=(lambda: M.iron(.4, .4, 7), (4.62, 7.42)), wax=(M.wax, (5.04, 7.42)))
ATLAS = {'floor': FLOOR, 'yard': YARD}
SHEET = 8                                                               # metres per atlas side


def cut(name, fn):
    t = time.time()
    p, m = fn()
    TEX.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(TEX / f'{name}.npz', **{k: (np.clip(v * .5 + .5, 0, 1) * 65535).astype(np.uint16) if k == 'normal' else (np.clip(v, 0, 1) * 65535).astype(np.uint16) if k != 'height' else v.astype(np.float32) for k, v in m.items()})
    (TEX / f'{name}.json').write_text(json.dumps(dict(w=p.w, h=p.h, stones=getattr(p, 'stones', []))))
    hf.save(TEX / f'{name}.look.png', hf.look(m))
    print(f'{name}: {time.time() - t:.1f} s', flush=True)


def maps(name):
    z = np.load(TEX / f'{name}.npz')
    return {k: z[k].astype(np.float32) / 65535 if k != 'height' else z[k] for k in z.files}


def main(a):
    names = [x for x in a if not x.startswith('-')]
    if '--pack' not in a:
        for lib in ATLAS.values():
            for n, (fn, _) in lib.items():
                if any(n == x or n.startswith(x) for x in names) or (not names and not (TEX / f'{n}.npz').exists()):
                    cut(n, fn)
    else:
        pack()


def pack():
    """Atlas pictures (colour, normal, ORM) and where each region lies, in pixels from the lower left corner."""
    n = SHEET * hf.OUT
    out = {}
    for a, lib in ATLAS.items():
        col, nor, orm = np.zeros((n, n, 3), np.float32), np.zeros((n, n, 3), np.float32), np.zeros((n, n, 3), np.float32)
        col[:], nor[:], orm[:] = (.09, .085, .07), (.5, .5, 1), (.6, .9, 0)
        reg = {}
        for name, (_, (x, y)) in lib.items():
            m = maps(name)
            h, w = m['ao'].shape
            x, y = int(round(x * hf.OUT)), int(round(y * hf.OUT))
            assert x + w <= n and y + h <= n, f'{name} leaves the sheet'
            for r2, (q, (X, Y, W, H)) in enumerate(reg.items()):
                assert x >= X + W or X >= x + w or y >= Y + H or Y >= y + h, f'{name} overlaps {q}'
            for dst, src in ((col, m['color']), (nor, m['normal']), (orm, hf.orm(m))):
                y0, y1, x0, x1 = max(0, y - 3), min(n, y + h + 3), max(0, x - 3), min(n, x + w + 3)
                if a == 'yard':                                          # gutter against bleeding
                    dst[y0:y1, x0:x1] = src[np.clip(np.arange(y0, y1) - y, 0, h - 1)][:, np.clip(np.arange(x0, x1) - x, 0, w - 1)]
            reg[name] = (x, y, w, h)
        for name, (X, Y, W, H) in reg.items():                           # again without gutters: neighbours may have run over the edge
            m = maps(name)
            col[Y:Y + H, X:X + W], nor[Y:Y + H, X:X + W], orm[Y:Y + H, X:X + W] = m['color'], m['normal'], hf.orm(m)
        for k, v in (('color', col), ('normal', nor), ('orm', orm)):
            hf.save(WORK / f'atlas_{a}_{k}.png', v)
        out[a] = dict(size=n, ppm=hf.OUT, regions=reg)
        print(a, f'{sum(w * h for _, _, w, h in reg.values()) / n / n:.0%} used', flush=True)
    earth = pack_earth()
    if earth:
        out['earth'] = earth
    (WORK / 'regions.json').write_text(json.dumps(out))


EARTH = {'rock': (0, 0), 'cliff': (4, 0), 'snow_soft': (0, 4), 'earth_frozen': (4, 4)}
EARTH_PPM = 192


def pack_earth():
    """Rock, cliff, snow and earth of arch_ground.py: 4 x 4 m each, a coarser sheet because nobody walks there."""
    import OpenImageIO as oiio
    if not all((TEX / f'{n}.npz').exists() for n in EARTH):
        print('earth: sculpts of arch_ground.py are missing')
        return None
    k = 4 * EARTH_PPM
    pic = {q: np.zeros((2 * k, 2 * k, 3), np.float32) for q in ('color', 'normal', 'orm')}
    reg = {}
    for name, (x, y) in EARTH.items():
        m = maps(name)
        x, y = x * EARTH_PPM, y * EARTH_PPM
        for q, a in (('color', m['color']), ('normal', m['normal'] * .5 + .5 if m['normal'].min() < 0 else m['normal']), ('orm', hf.orm(m))):
            b = oiio.ImageBuf(oiio.ImageSpec(a.shape[1], a.shape[0], 3, oiio.FLOAT))
            b.set_pixels(b.roi, a.astype(np.float32).copy())
            pic[q][y:y + k, x:x + k] = np.clip(oiio.ImageBufAlgo.resize(b, roi=oiio.ROI(0, k, 0, k, 0, 1, 0, 3)).get_pixels(oiio.FLOAT), 0, 1)
        reg[name] = (x, y, k, k)
    for q, v in pic.items():
        hf.save(WORK / f'atlas_earth_{q}.png', v)
    print('earth packed', flush=True)
    return dict(size=2 * k, ppm=EARTH_PPM, regions=reg)


if __name__ == '__main__':
    main(sys.argv[1:])
