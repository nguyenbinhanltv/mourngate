"""Props kit of MOURNGATE: public/assets/env/props.glb, and vault.glb with the second set of halls.

One command rebuilds everything (short Blender jobs through the machine queue):   python3 tools/blender/env/props_all.py
Single steps (BL = node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python):
  $BL tools/blender/env/props.py -- build urn crate          model and bake pieces (about four per job)
  $BL tools/blender/env/props.py -- assemble [out=x.glb]     atlases, GLB, check
  $BL tools/blender/env/props.py -- assemble-vault           the same for vault.glb
  $BL tools/blender/env/props.py -- peek out.png urn crate   close-ups at the game pitch
  $BL tools/blender/env/props.py -- game out.png urn crate   true size in the game camera
  $BL tools/blender/env/props.py -- layout                   tile use of the three atlases
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import props_lib as L  # noqa: E402
import props_stone, props_craft, props_organic, props_vault  # noqa: E401, E402, F401

if __name__ == '__main__':
    a = L.mg.util.args()
    cmd, rest = a[0], a[1:]
    if cmd == 'build':
        L.build(rest)
    elif cmd.startswith('assemble'):
        out = rest.pop(0)[4:] if rest and rest[0].startswith('out=') else None
        L.assemble(rest or None, out, 'vault' if cmd.endswith('vault') else 'props')
    elif cmd == 'peek':
        y = (25, 205)
        if rest[0].startswith('yaw='):
            y = tuple(float(v) for v in rest.pop(0)[4:].split(','))
        L.peek(rest[1:], rest[0], yaws=y, cols=4 if len(rest) > 2 else 2, cell=420 if len(rest) > 3 else 640)
    elif cmd == 'game':
        L.game_view(rest[1:] or list(L.PIECES), rest[0])
    elif cmd == 'layout':
        L.layout()
        print('missing builders', [n for n in L.KIT if n not in L.PIECES])
    else:
        raise SystemExit(__doc__)
