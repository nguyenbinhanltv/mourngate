"""Makes the font of the Vietnamese version out of Vollkorn:
  public/assets/fonts/viet.woff2       what the game loads
  tests/fixtures/viet-metrics.json     how wide and how high its signs are, for the tests

Only whoever changes the font needs this. Nothing of the build or of the tests runs it.

The source is Vollkorn by Friedrich Althausen, SIL Open Font License 1.1, without a reserved name:
  https://github.com/googlefonts/Vollkorn-Typeface, commit 38ab7a896bd6b163ac7f834ec696d6c68e5dedd6
  fonts/variable/Vollkorn[wght].ttf    the letters; SHA256 below is that of this file
  OFL.txt                              lies unchanged in public/assets/fonts and has to stay beside the font

  python3 -m venv artifacts/tmp/font/venv
  artifacts/tmp/font/venv/bin/pip install fonttools==4.69.1 brotli==1.2.1
  artifacts/tmp/font/venv/bin/python -I scripts/fonts/viet.py <the ttf>
  pnpm assets:manifest

The same source and the same two tools give the same bytes every time.
"""
import hashlib
import io
import json
import pathlib
import sys
import unicodedata

import brotli
import fontTools
from fontTools import subset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SHA256 = 'd4d26fd39d2d41c7079d12bc06081e8262d0ed03bac16ff9083481f44faf92fa'
TOOLS = {'fontTools': (fontTools.version, '4.69.1'), 'brotli': (brotli.__version__, '1.2.1')}
ROOT = pathlib.Path(__file__).resolve().parents[2]
FONT = ROOT / 'public/assets/fonts/viet.woff2'
METRICS = ROOT / 'tests/fixtures/viet-metrics.json'
LIMIT = 60_000

FAMILY, POSTSCRIPT = 'Mourngate Viet', 'MourngateViet'
WEIGHTS = (400, 700)
MEASURED = (400, 600, 700)  # text, titles, bold
# A browser puts the text into a line by what the font says of its own height. Vollkorn says 952 and 441, and would stand an
# eighth of the letter size too high in every row and button. These two are what its highest letter and its deepest bracket
# need, and with them the text is within a fiftieth of where PT Serif stands, the face of the English version.
ASCENT, DESCENT = 1060, 280
# How far the grave of ầ stands out on the left. The acute of ấ does it by 94 on the right, but there a V or đ may stand close.
GRAVE = 60

# Every vowel with every tone, and the barred d. In one piece (NFC), as the texts are written.
TONES = ('', '\u0300', '\u0301', '\u0303', '\u0309', '\u0323')
SMALL = [unicodedata.normalize('NFC', vowel + tone) for vowel in 'aăâeêioôơuưy' for tone in TONES] + ['đ']
LETTERS = SMALL + [c.upper() for c in SMALL]
ASCII = [chr(c) for c in range(0x20, 0x7f)]
# What the texts of the game have beyond the keys of a keyboard: dashes, quotes, dots, arithmetic, and the arrows of a gamepad.
SIGNS = [*'\u00a0–—‘’“”…·×−°←↑→↓']


def need(ok, text):
    if not ok:
        sys.exit(f'viet.py: {text}')


def again(font):
    """Written and read once more. The instancer leaves tables behind that the subsetter cannot cut."""
    data = io.BytesIO()
    font.save(data)
    data.seek(0)
    return TTFont(data, recalcTimestamp=False)


def lining(font):
    """Gives the ten digits the shapes that stand on the line and are equally wide. Vollkorn has them behind two switches, and a canvas has no switches."""
    gsub = font['GSUB'].table
    swap = {}
    for tag in ('lnum', 'tnum'):
        found = {i for r in gsub.FeatureList.FeatureRecord if r.FeatureTag == tag for i in r.Feature.LookupListIndex}
        swap[tag] = {a: b for i in found for s in gsub.LookupList.Lookup[i].SubTable for a, b in getattr(s, 'ExtSubTable', s).mapping.items()}
    figures = {code: swap['tnum'][swap['lnum'][name]] for code, name in font.getBestCmap().items() if 0x30 <= code <= 0x39}
    for table in font['cmap'].tables:
        table.cmap.update(figures)


def graves(font):
    """Vollkorn hangs the grave of ầ ề ồ on the right of the roof, where ấ ế ố have the acute. At the sizes of the game nobody can tell
    thề from thế then, and both are words. On the left, where Georgia has it, it is plain."""
    shapes = font['glyf']
    for letter in 'ầềồẦỀỒ':
        name = font.getBestCmap()[ord(letter)]
        parts = [part.glyphName for part in shapes[name].components]
        roof, grave = parts.index('uni0302.case'), parts.index('gravecomb.case')
        shapes[name].components[grave].x = shapes[name].components[roof].x - GRAVE
        for heavier in font['gvar'].variations[name]:
            move = heavier.coordinates
            move[grave] = (move[roof][0], move[grave][1])


def cut(font):
    font['fvar'].instances = []  # names of ready weights, for the menus of a word processor
    options = subset.Options()
    options.layout_features = ['kern']  # the ligatures are all for f, which Vietnamese does not have
    options.layout_scripts = ['DFLT', 'latn.dflt']
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 25]
    options.notdef_outline = True
    options.hinting = True  # there is none in the letters, only two words for old rasterizers against gaps in thin strokes
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=[ord(c) for c in ASCII + LETTERS + SIGNS])
    subsetter.subset(font)


def rename(font):
    """A name of its own, because it is no longer the font that its author published. His rights and the licence stay in it."""
    names = font['name']
    version = names.getDebugName(5)
    new = {
        1: FAMILY, 2: 'Regular', 3: f'{version}; {POSTSCRIPT}-Regular', 4: f'{FAMILY} Regular', 6: f'{POSTSCRIPT}-Regular', 25: POSTSCRIPT,
        10: f'A part of Vollkorn, {version}, changed for the game Mourngate by scripts/fonts/viet.py: Latin and Vietnamese letters only, '
            'weights 400 to 700, lining figures of equal width, the grave left of the circumflex, another height of the line, another name.',
    }
    for number, text in new.items():
        names.setName(text, number, 3, 1, 0x409)


def lines(font):
    font['hhea'].ascent = font['OS/2'].sTypoAscender = font['OS/2'].usWinAscent = ASCENT
    font['hhea'].descent = font['OS/2'].sTypoDescender = -DESCENT
    font['OS/2'].usWinDescent = DESCENT
    font['hhea'].lineGap = font['OS/2'].sTypoLineGap = 0


def box(shapes, name):
    pen = BoundsPen(shapes)
    shapes[name].draw(pen)
    return pen.bounds


def pairs(font, glyphs):
    """(left, right) -> thousandths of an em, for the glyphs that stand closer together or further apart. The first table that knows a pair decides, as in a browser."""
    gpos = font['GPOS'].table
    kern = {i for r in gpos.FeatureList.FeatureRecord if r.FeatureTag == 'kern' for i in r.Feature.LookupListIndex}
    out = {}
    for i in sorted(kern):
        seen = {}
        for table in gpos.LookupList.Lookup[i].SubTable:
            table = getattr(table, 'ExtSubTable', table)
            covered = set(table.Coverage.glyphs)
            if table.Format == 1:
                for left, row in zip(table.Coverage.glyphs, table.PairSet):
                    for r in row.PairValueRecord:
                        seen.setdefault((left, r.SecondGlyph), r.Value1.XAdvance if r.Value1 else 0)
                continue
            first, second = table.ClassDef1.classDefs, table.ClassDef2.classDefs
            for left in glyphs:
                if left not in covered:
                    continue
                row = table.Class1Record[first.get(left, 0)].Class2Record
                for right in glyphs:
                    value = row[second.get(right, 0)].Value1
                    seen.setdefault((left, right), value.XAdvance if value else 0)
        for pair, value in seen.items():
            out[pair] = out.get(pair, 0) + value
    return {pair: value for pair, value in out.items() if value}


def measure(data):
    """What a browser will find in the finished file. Numbers are thousandths of the letter size."""
    out = {'font': hashlib.sha256(data).hexdigest(), 'line': [ASCENT, DESCENT], 'highest': {}, 'lowest': {}, 'deepest sign': {}, 'width': {}, 'kern': {}}
    together = {}
    for weight in MEASURED:
        font = again(instancer.instantiateVariableFont(TTFont(io.BytesIO(data), recalcTimestamp=False), {'wght': weight}))
        need(font['head'].unitsPerEm == 1000, 'the units are no thousandths')
        cmap = {chr(code): name for code, name in font.getBestCmap().items()}
        boxes = {c: box(font.getGlyphSet(), name) for c, name in cmap.items() if not c.isspace()}
        letters = [b for c, b in boxes.items() if c.isalpha()]
        out['highest'][weight] = round(max(b[3] for b in letters))
        out['lowest'][weight] = round(-min(b[1] for b in letters))
        out['deepest sign'][weight] = round(-min(b[1] for b in boxes.values()))
        out['width'][weight] = {c: font['hmtx'][name][0] for c, name in cmap.items()}
        found = pairs(font, set(cmap.values()))
        for a, left in cmap.items():
            for b, right in cmap.items():
                if (left, right) in found:
                    together.setdefault((a, b), {})[weight] = found[left, right]
    # Most letters behave like others: A like Ả. First those with the same neighbours on the right, then the same on the left.
    rows = {}
    for (a, b), value in together.items():
        rows.setdefault(a, {})[b] = tuple(value.get(w, 0) for w in MEASURED)
    alike = {}
    for a, row in rows.items():
        alike.setdefault(tuple(sorted(row.items())), []).append(a)
    for row, left in alike.items():
        by_value = {}
        for b, value in row:
            by_value.setdefault(value, []).append(b)
        out['kern'][''.join(left)] = {''.join(right): list(value) for value, right in by_value.items()}
    return out


def table(sizes):
    """As JSON with one line for each row, so that a change can be read."""
    def line(value):
        return json.dumps(value, ensure_ascii=False, separators=(',', ':'))

    def block(rows):
        return '{\n  ' + ',\n  '.join(f'{line(str(k))}: {line(v)}' for k, v in rows.items()) + '\n }'

    return '{\n ' + ',\n '.join(f'{line(k)}: {block(v) if k in ("width", "kern") else line(v)}' for k, v in sizes.items()) + '\n}\n'


def main():
    need(len(sys.argv) == 2, 'usage: python -I scripts/fonts/viet.py <Vollkorn[wght].ttf>')
    for name, (here, wanted) in TOOLS.items():
        need(here == wanted, f'{name} is {here}, and the font was made with {wanted}')
    source = pathlib.Path(sys.argv[1]).read_bytes()
    need(hashlib.sha256(source).hexdigest() == SHA256, 'this is another file than the one the font was made of')

    font = TTFont(io.BytesIO(source), recalcTimestamp=False)
    graves(font)
    font = again(instancer.instantiateVariableFont(font, {'wght': WEIGHTS}))
    lining(font)
    cut(font)
    rename(font)
    lines(font)
    font.flavor = 'woff2'
    data = io.BytesIO()
    font.save(data)
    data = data.getvalue()

    done = TTFont(io.BytesIO(data))
    lost = [f'{c} (U+{ord(c):04X})' for c in ASCII + LETTERS + SIGNS if ord(c) not in done.getBestCmap()]
    need(not lost, f'no {", ".join(lost)}')
    need('DSIG' not in done, 'it has a signature, which belongs to the file before the changes')
    need(all(done['name'].getDebugName(n) for n in (0, 13, 14)), 'the lines about rights and licence are gone')
    need(len(data) <= LIMIT, f'{len(data)} bytes, the limit is {LIMIT}')
    sizes = measure(data)
    need(max(sizes['highest'].values()) <= ASCENT and max(sizes['deepest sign'].values()) <= DESCENT, f'signs stand out of the line: {sizes["highest"]}, {sizes["deepest sign"]}')

    FONT.write_bytes(data)
    METRICS.write_text(table(sizes), encoding='utf-8')
    print(f'{FONT.relative_to(ROOT)}: {len(data)} bytes, {done["maxp"].numGlyphs} glyphs, highest {sizes["highest"]}, lowest {sizes["lowest"]}')


if __name__ == '__main__':
    main()
