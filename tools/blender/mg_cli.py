"""blender -b --factory-startup --python-exit-code 1 --python tools/blender/mg_cli.py -- sheet in.glb out.png [clip ...]
                                                                              ... -- check in.glb [anim-events.json] [height] [max_tris]
                                                                              ... -- static in.glb            (props and kits)
                                                                              ... -- lineup in.glb out.png    (props and kits)
                                                                              ... -- icon in.glb out.png [size] [roll]"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import mg  # noqa: E402

a = mg.util.args()
if a[0] == 'sheet':
    mg.preview.sheet(a[1], a[2], clips=a[3:] or None)
elif a[0] == 'check':
    mg.export.check(a[1], events_path=a[2] if len(a) > 2 else None, height=float(a[3]) if len(a) > 3 else None, max_tris=int(a[4]) if len(a) > 4 else None)
elif a[0] == 'static':
    mg.export.check(a[1], skinned=False)
elif a[0] == 'lineup':
    mg.preview.lineup(a[1], a[2])
elif a[0] == 'icon':
    ms, _, _ = mg.preview._load(a[1])
    mg.preview.item_icon(ms, a[2], int(a[3]) if len(a) > 3 else 256, roll=float(a[4]) if len(a) > 4 else 0)
else:
    raise SystemExit(__doc__)
