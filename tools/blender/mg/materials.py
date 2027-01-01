"""Procedural high-poly materials. One layered 'smart' material, presets per substance, colours from the art bible.

They read attributes written by sculpt.finish / bake: mg_edge, mg_cav, mg_ao, mg_pos (assembled position in metres).
"""
import bpy

from .util import lin


class G:
    """Tiny node-graph builder: every method returns an output socket; numbers and sockets mix freely."""

    def __init__(self, tree):
        self.t = tree

    def node(self, kind, inputs=(), out=0, **props):
        n = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs.items() if isinstance(inputs, dict) else enumerate(inputs)):
            self.put(n.inputs[k], v)
        return n.outputs[out]

    def put(self, sock, v):
        if v is None:
            return
        if isinstance(v, bpy.types.NodeSocket):
            self.t.links.new(v, sock)
        elif sock.type == 'RGBA':
            sock.default_value = (*lin(v), 1) if not isinstance(v, (int, float)) else (v, v, v, 1)
        else:
            sock.default_value = v

    def math(self, op, a, b=0.0, c=None, clamp=False):
        return self.node('ShaderNodeMath', [a, b] + ([c] if c is not None else []), operation=op, use_clamp=clamp)

    def add(self, a, b): return self.math('ADD', a, b)
    def sub(self, a, b): return self.math('SUBTRACT', a, b)
    def mul(self, a, b): return self.math('MULTIPLY', a, b)
    def sat(self, a): return self.math('ADD', a, 0.0, clamp=True)

    def step(self, x, lo, hi, a=0.0, b=1.0):
        return self.node('ShaderNodeMapRange', [x, lo, hi, a, b], interpolation_type='SMOOTHSTEP')

    def mix(self, f, a, b, blend='MIX'):
        n = self.t.nodes.new('ShaderNodeMix')
        n.data_type, n.blend_type, n.clamp_factor = 'RGBA', blend, True
        for s, v in ((n.inputs[0], f), (n.inputs[6], a), (n.inputs[7], b)):
            self.put(s, v)
        return n.outputs[2]

    def lerp(self, f, a, b):
        return self.add(a, self.mul(f, self.sub(b, a)))

    def attr(self, name, out=2):  # 0 colour, 1 vector, 2 factor
        return self.node('ShaderNodeAttribute', out=out, attribute_name=name)

    def scale(self, v, s):
        return self.node('ShaderNodeVectorMath', [v, s], operation='MULTIPLY')

    def noise(self, v, scale, detail=4.0, rough=0.55, distort=0.0):
        return self.node('ShaderNodeTexNoise', {'Vector': v, 'Scale': scale, 'Detail': detail, 'Roughness': rough, 'Distortion': distort})

    def voronoi(self, v, scale, feature='F1'):
        return self.node('ShaderNodeTexVoronoi', {'Vector': v, 'Scale': scale}, feature=feature)

    def wave(self, v, scale, axis='X', distort=1.0, detail=1.0):
        return self.node('ShaderNodeTexWave', {'Vector': v, 'Scale': scale, 'Distortion': distort, 'Detail': detail}, out=1, bands_direction=axis)


BASE = dict(
    base='#555555', dark='#333333', light='#777777',   # three tones blended by large noise: `var` = how much
    var=1.0, macro=5.0, tint='#4a3a30', tint_amount=0.25,
    rough=0.7, rough_var=0.15, metal=0.0,
    edge='#999999', edge_amount=0.6, edge_lo=0.35, edge_hi=0.75, edge_rough=0.5, edge_metal=None,
    dirt='#14110e', dirt_amount=0.75, dirt_rough=0.9,
    grime='#1b1713', grime_amount=0.5, grime_z=(0.0, 0.7),  # soot and mud that fades out between two heights (metres)
    streaks=0.25, streak_scale=14.0,
    patina=None, patina_amount=0.0, patina_scale=7.0, patina_rough=0.85, patina_metal=0.0,
    scratches=0.0, pattern=None, pattern_scale=1.0, pattern_dark=0.3,
    bump=0.25, micro=60.0, snow=0.0, detail=1.0,       # detail 3 = finer noise for small props (bells, buckles)
    emit=None, emit_strength=0.0, sss=0.0,
)

PRESETS = dict(
    blackened_steel=dict(base='#3a3c3e', dark='#232528', light='#4c4e4e', tint='#4a352a', tint_amount=0.22, metal=0.92, rough=0.46, rough_var=0.22, edge='#a8a395', edge_amount=0.8, edge_lo=0.45, edge_hi=0.95, edge_rough=0.32,
                         dirt='#17130f', patina='#5a3220', patina_amount=0.22, patina_scale=6, scratches=0.55, streaks=0.3, grime_amount=0.35, bump=0.14, micro=45),
    rusted_iron=dict(base='#4a2f22', dark='#23262a', light='#6a3a26', macro=9, tint='#7d4a2a', tint_amount=0.4, metal=0.45, rough=0.82, edge='#77706a', edge_amount=0.55, edge_metal=0.85, edge_rough=0.5,
                     dirt='#120d0b', patina='#7a4427', patina_amount=0.45, patina_scale=16, bump=0.5, micro=70, streaks=0.5),
    bronze=dict(base='#6e5a34', dark='#40351f', light='#8a6b3a', tint='#4a3a22', metal=0.9, rough=0.48, edge='#c2a468', edge_amount=0.7, edge_rough=0.32, dirt='#15140d',
                patina='#3f6a5c', patina_amount=0.6, patina_scale=6, scratches=0.35, streaks=0.55, bump=0.16),
    brass=dict(base='#8a6b3a', dark='#574322', light='#a98648', metal=0.95, rough=0.42, edge='#dcc28a', edge_rough=0.28, dirt='#17120b', patina='#3f5a4c', patina_amount=0.15, scratches=0.4, bump=0.1),
    leather=dict(base='#3f2c21', dark='#261b16', light='#5a4030', tint='#2f2624', rough=0.68, edge='#8a6b4e', edge_amount=0.6, edge_rough=0.75, dirt='#0f0b09', pattern='pores', pattern_scale=1.0, scratches=0.3, bump=0.35),
    linen=dict(base='#9a907a', dark='#6b6152', light='#cfc5ae', macro=6, tint='#6d5844', tint_amount=0.45, rough=0.93, edge='#cfc5ae', edge_amount=0.22, dirt='#3a2e23', dirt_amount=0.75,
               grime='#2c221a', grime_amount=0.85, pattern='weave', pattern_dark=0.14, streaks=0.45, bump=0.18),
    wool=dict(base='#33302c', dark='#1d1b1a', light='#47423b', tint='#4a3328', tint_amount=0.25, rough=0.96, edge='#5d564b', edge_amount=0.22, dirt='#0c0a09', grime='#3b3026', grime_amount=0.65,
              pattern='weave', pattern_dark=0.15, streaks=0.35, bump=0.2),
    bone=dict(base='#8d8468', dark='#5f563f', light='#b5aa88', tint='#5a4028', tint_amount=0.4, rough=0.72, edge='#cfc5a4', edge_amount=0.5, dirt='#1f160e', dirt_amount=0.95, pattern='pores', pattern_dark=0.2, streaks=0.3, bump=0.3),
    dead_skin=dict(base='#5d5a4f', dark='#3b3a35', light='#7a7564', macro=7, tint='#5a3230', tint_amount=0.4, rough=0.62, rough_var=0.25, edge='#8d8672', edge_amount=0.35, dirt='#1c1412', dirt_amount=0.9,
                   pattern='veins', pattern_dark=0.3, bump=0.3, micro=80, streaks=0.2),
    wax=dict(base='#c4b48c', dark='#8f7c56', light='#d9cba6', tint='#7a5a34', tint_amount=0.3, rough=0.42, rough_var=0.12, edge='#eee3c4', edge_amount=0.4, edge_rough=0.4, dirt='#4a3520', dirt_amount=0.6,
             grime='#3a2a1c', grime_amount=0.25, streaks=0.3, bump=0.08, micro=25),
    wood=dict(base='#3a2f28', dark='#1f1915', light='#5a4a3c', tint='#4a3422', rough=0.85, edge='#857361', edge_amount=0.65, edge_rough=0.8, dirt='#0b0807', pattern='grain', pattern_dark=0.55, streaks=0.3, bump=0.5),
    stone_crypt=dict(base='#6a6858', dark='#444531', light='#86836e', macro=2.2, tint='#5a4a38', tint_amount=0.35, rough=0.86, edge='#a5a18a', edge_amount=0.5, edge_rough=0.8, dirt='#13130b', dirt_amount=0.9,
                     grime='#1d1a12', grime_amount=0.45, streaks=0.5, streak_scale=5, pattern='pores', pattern_scale=0.5, pattern_dark=0.2, bump=0.45, micro=35),
    stone_wet=dict(base='#454c4a', dark='#2f3432', light='#69706e', macro=2.0, tint='#3a3a2c', tint_amount=0.35, rough=0.55, rough_var=0.35, edge='#8b918c', edge_amount=0.45, dirt='#0f1211', grime='#232620', grime_amount=0.5,
                   streaks=0.55, streak_scale=5, pattern='pores', pattern_scale=0.5, pattern_dark=0.2, bump=0.4, micro=35),
    stone_drowned=dict(base='#5e605c', dark='#3e413d', light='#7c7e76', macro=2.0, tint='#4b5a50', tint_amount=0.3, rough=0.5, rough_var=0.4, edge='#94978c', edge_amount=0.4, dirt='#121512', grime='#262b22', grime_amount=0.6,
                       streaks=0.6, streak_scale=5, pattern='pores', pattern_scale=0.5, pattern_dark=0.2, bump=0.4, micro=35),
    snow=dict(base='#9da09d', dark='#7a8486', light='#b9bab5', macro=2.5, tint='#7b8a90', tint_amount=0.3, rough=0.75, edge='#c4c5bf', edge_amount=0.3, dirt='#5a5a52', dirt_amount=0.4, grime='#4b4338', grime_amount=0.0,
              streaks=0.0, bump=0.35, micro=90),
)


def smart(name, preset=None, **over):
    """Layered material. smart('helm', 'blackened_steel', patina_amount=.4, base='#2a2c2e')."""
    p = {**BASE, **(PRESETS[preset] if preset else {}), **over}
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    g = G(t)
    P0 = g.attr('mg_pos', 1)
    P = g.scale(P0, (p['detail'],) * 3) if p['detail'] != 1 else P0
    edge, cav, ao = g.attr('mg_edge'), g.attr('mg_cav'), g.attr('mg_ao')
    z = g.node('ShaderNodeSeparateXYZ', [P0], out=2)
    nz = g.node('ShaderNodeSeparateXYZ', [g.node('ShaderNodeNewGeometry', out=1)], out=2)
    n1, n2, n3 = g.noise(P, p['macro'], 5, 0.6, 0.4), g.noise(g.scale(P, (1.3, 0.9, 1.1)), p['macro'] * 2.7, 4, 0.6), g.noise(P, p['macro'] * 0.6, 3)
    fine = g.noise(P, p['micro'], 3, 0.6)
    # tones
    c = g.mix(g.mul(g.step(n1, 0.68, 0.3), p['var']), p['base'], p['dark'])
    c = g.mix(g.mul(g.step(n2, 0.5, 0.72), p['var'] * 0.8), c, p['light'])
    c = g.mix(g.mul(g.step(n3, 0.48, 0.68), p['tint_amount']), c, p['tint'])
    rough = g.add(p['rough'], g.mul(g.sub(n2, 0.5), p['rough_var'] * 2))
    metal, height = p['metal'], g.mul(fine, 0.5)
    # pattern
    s = p['pattern_scale']
    pat = None
    if p['pattern'] == 'weave':
        w = g.noise(P, 9, 2)
        q = g.node('ShaderNodeVectorMath', [P, g.node('ShaderNodeCombineXYZ', [g.mul(w, .03), g.mul(w, .03), g.mul(w, .05)])], operation='ADD')
        pat = g.mul(g.add(g.wave(q, 42 * s, 'Z', 1.5, 2), g.wave(q, 42 * s, 'DIAGONAL', 1.5, 2)), 0.5)
    elif p['pattern'] == 'grain':
        pat = g.noise(g.scale(P, (1, 1, 0.06)), 38 * s, 5, 0.7, 0.6)
    elif p['pattern'] == 'pores':
        pat = g.step(g.voronoi(P, 70 * s), 0.12, 0.5)
    elif p['pattern'] == 'veins':
        pat = g.step(g.math('ABSOLUTE', g.sub(g.noise(P, 11 * s, 3, 0.55, 1.2), 0.5)), 0.0, 0.045)
    if pat is not None:
        c = g.mix(g.mul(g.sub(1.0, pat), p['pattern_dark']), c, g.mix(0.7, c, p['dirt']))
        height = g.add(height, pat)
    if p['streaks']:
        st = g.noise(g.scale(P, (1, 1, 0.09)), p['streak_scale'], 4, 0.6)
        c = g.mix(g.mul(g.step(st, 0.48, 0.7), p['streaks']), c, g.mix(0.65, c, p['dirt']))
        rough = g.add(rough, g.mul(g.sub(st, 0.5), 0.2))
    if p['scratches']:
        a, b = g.noise(g.scale(P, (1, 0.7, 0.05)), 90, 2, 0.5, 0.8), g.noise(g.scale(P, (0.06, 0.1, 1)), 80, 2, 0.5, 0.8)
        sc = g.mul(g.mul(g.step(g.math('MAXIMUM', a, b), 0.66, 0.72), g.step(n2, 0.42, 0.6)), p['scratches'])
        c = g.mix(sc, c, p['edge'])
        height = g.sub(height, g.mul(sc, 0.8))
    if p['patina']:
        pn = g.noise(P, p['patina_scale'], 6, 0.65, 0.6)
        lvl = 0.72 - 0.3 * p['patina_amount']
        pm = g.step(g.add(pn, g.add(g.mul(cav, 0.28), g.mul(g.sub(1.0, ao), 0.2))), lvl, lvl + 0.12)
        pm = g.mul(pm, min(1.0, 0.55 + p['patina_amount']))
        c = g.mix(pm, c, g.mix(g.step(fine, 0.35, 0.65), g.mix(0.45, p['patina'], '#000000'), p['patina']))
        rough, metal = g.lerp(pm, rough, p['patina_rough']), g.lerp(pm, metal, p['patina_metal'])
        height = g.add(height, g.mul(pm, 0.6))
    # soot and mud from below, dirt in creases, worn edges on top
    if p['grime_amount']:
        gz = g.step(g.add(z, g.mul(g.sub(n1, 0.5), 0.9 * (p['grime_z'][1] - p['grime_z'][0]))), p['grime_z'][1], p['grime_z'][0])
        gm = g.mul(gz, p['grime_amount'])
        c, rough = g.mix(gm, c, p['grime']), g.lerp(gm, rough, 0.92)
        metal = g.lerp(gm, metal, p['metal'] * 0.5) if p['metal'] else metal
    dm = g.sat(g.mul(g.add(g.mul(cav, 1.1), g.mul(g.step(ao, 0.75, 0.15), 0.8)), g.mul(g.step(n2, 0.25, 0.6, 0.5, 1.0), p['dirt_amount'])))
    c, rough = g.mix(dm, c, p['dirt']), g.lerp(dm, rough, p['dirt_rough'])
    metal = g.lerp(dm, metal, p['metal'] * 0.35) if p['metal'] else metal
    brk = g.mul(g.sub(g.noise(P, 24, 4, 0.65), 0.5), g.step(edge, 0.12, 0.5, 0.0, 1.9))    # breaks the line up, but never on flat areas
    em = g.mul(g.step(g.add(edge, brk), p['edge_lo'], p['edge_hi']), p['edge_amount'])
    em = g.mul(em, g.step(ao, 0.2, 0.6, 0.35, 1.0))
    c, rough = g.mix(em, c, p['edge']), g.lerp(em, rough, p['edge_rough'])
    if p['metal'] or p['edge_metal']:
        metal = g.lerp(em, metal, p['edge_metal'] if p['edge_metal'] is not None else p['metal'])
    if p['snow']:
        sm = g.mul(g.step(g.add(nz, g.mul(g.sub(n2, 0.5), 0.9)), 0.95 - 0.5 * p['snow'], 1.1 - 0.5 * p['snow']), g.step(ao, 0.2, 0.5))
        c, rough = g.mix(sm, c, g.mix(n1, '#848e90', '#b9bab5')), g.lerp(sm, rough, 0.8)
        metal = g.lerp(sm, metal, 0.0)
        height = g.add(height, g.mul(sm, 0.8))
    b = t.nodes.new('ShaderNodeBsdfPrincipled')
    g.put(b.inputs['Base Color'], c)
    g.put(b.inputs['Roughness'], g.math('MINIMUM', g.math('MAXIMUM', rough, 0.08), 1.0))
    g.put(b.inputs['Metallic'], metal if not isinstance(metal, bpy.types.NodeSocket) else g.sat(metal))
    if p['bump']:
        nb = t.nodes.new('ShaderNodeBump')
        nb.inputs['Strength'].default_value = min(1.0, p['bump'])
        nb.inputs['Distance'].default_value = 0.004
        g.put(nb.inputs['Height'], height)
        t.links.new(nb.outputs[0], b.inputs['Normal'])
    if p['emit'] and p['emit_strength']:
        g.put(b.inputs['Emission Color'], p['emit'])
        b.inputs['Emission Strength'].default_value = p['emit_strength']
    if p['sss']:
        b.inputs['Subsurface Weight'].default_value = p['sss']
        b.inputs['Subsurface Radius'].default_value = (0.03, 0.015, 0.008)
    out = t.nodes.new('ShaderNodeOutputMaterial')
    t.links.new(b.outputs[0], out.inputs[0])
    m['mg_preset'] = preset or ''
    return m


def _make(preset):
    def f(name=None, **over):
        return smart(name or preset, preset, **over)
    f.__name__ = preset
    f.__doc__ = f'{preset}: smart(name, "{preset}", **over).'
    return f


for _p in PRESETS:
    globals()[_p] = _make(_p)


def ember(name='ember', color='#ffb46a', strength=4.0, **over):
    """Glowing nail tips, candle cores, bell cracks (baked to the emissive map)."""
    return smart(name, None, **{**dict(base='#3a1c10', dark='#1c0f0a', light=color, rough=0.6, dirt_amount=0.2, edge_amount=0, emit=color, emit_strength=strength), **over})


def coals(name='coals', strength=1.0, **over):
    """Coals whose light follows the vertex attribute `heat` (0..1): black crust, dark red, orange, and a yellow that only the hottest spots reach.
    One colour for all of them, as strong as a flame, is a flat patch of pink on the character panel and of orange in the game. The steps are a part of
    2.6, the emissive strength in the files of the bodies and the gear; give strength=2.6 where the material itself is rendered."""
    m = smart(name, None, **{**dict(base='#21130e', dark='#0e0807', light='#3a1e14', edge='#5b2c1a', edge_amount=.3, rough=.85, dirt_amount=.5, detail=2, emit='#ffffff', emit_strength=strength), **over})
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    heat, ramp = nodes.new('ShaderNodeAttribute'), nodes.new('ShaderNodeValToRGB')
    heat.attribute_name = 'heat'
    e = ramp.color_ramp.elements
    for i, (at, c) in enumerate(((0, (.004, .0003, .0001)), (.25, (.045, .0025, .0006)), (.52, (.19, .024, .002)), (.80, (.40, .115, .006)), (1, (.60, .33, .025)))):
        k = e[i] if i < 2 else e.new(at)
        k.position, k.color = at, (*c, 1)
    link(heat.outputs[2], ramp.inputs[0])
    link(ramp.outputs[0], next(n for n in nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Color'])
    return m
