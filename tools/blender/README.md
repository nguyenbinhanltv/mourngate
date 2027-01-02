# mg: the MOURNGATE art toolkit (Blender 5.3.1, headless)

One Python package, `tools/blender/mg/`, that takes a script from primitives to a checked GLB. `example_figure.py` is a full character in about 190 lines: copy it.

```sh
BL="node scripts/slot.mjs blender 2 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python"
$BL tools/blender/example_figure.py                         # every stage
$BL tools/blender/example_figure.py -- rig preview          # only these stages (each stage saves a .blend)
$BL tools/blender/mg_cli.py -- sheet in.glb out.png [clip ...]
$BL tools/blender/mg_cli.py -- check in.glb anim-events.json 1.95 45000
$BL tools/blender/mg_cli.py -- lineup kit.glb out.png       # props and kits
$BL tools/blender/mg_cli.py -- static kit.glb               # check a kit
$BL tools/blender/mg_cli.py -- icon item.glb out.png 256 45 # size, roll in degrees
```

```python
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[N] / 'tools/blender'))   # N = depth of your script below the repo root
import mg
from mg import scene as S, sculpt as K, materials as M, bake as B, rig as R, animate as A, export as X, preview as V
```

## Conventions (read this once)

| | Blender (while you build) | GLB / three.js |
|---|---|---|
| Up / forward / character's left | +Z / **-Y** / +X | +Y / **+Z** / +X |
| Weapon and socket: grip to tip | local **+Z** | local **+Y** |
| Weapon and socket: cutting edge | local +X | local +X |

* **Weapons**: grip at the origin, blade up +Z, cutting edge towards +X. Attached to `Socket_RightHand` in the game it then sits right without a rotation.
* Every primitive returns an object with an **identity matrix**; its mesh is already in world space. Move things with `S.place`, never with `obj.location`.
* Points are numpy arrays or tuples in metres. Rotations you pass are degrees.
* Same seed, same mesh. Never use `random`.
* The workflow is `high -> Parts -> bake -> bind -> clips -> export -> check -> sheet`.

## Staged runs

`mg.run({'high': fn, 'bake': fn, 'rig': fn, 'preview': fn}, work_dir)` runs the stages named after `--` (default all), and saves `<work_dir>/<stage>.blend` after each one, so you can redo poses without baking again. On a busy machine run one stage per job: a bake that takes 15 s alone can take minutes when both slots and the tests are running. End the `high` stage with `P.tag()`, start `bake` with `mg.Parts.load()`.
`mg.log(...)` prints with timings. `mg.set_mat(obj, mat)` puts one material on every face (**use it instead of `materials.append` after `fuse` or `boolean`**).

## scene (S): primitives

| Function | Notes |
|---|---|
| `mg.reset(fps=30, seed=1)` / `S.rng(seed)` / `S.collection(name)` | empty file; numpy Generator |
| `S.spline(pts, n, closed=False)` | Catmull-Rom, even arc length |
| `S.tube(name, pts, radii, seg=14, sub=None, up=None, caps=True, closed=False, section=None, twist=0, mat=None)` | the workhorse (alias `capsule_chain`): limbs, horns, wires. `radii` one per point, or `(side, front)` pairs for flattened limbs |
| `S.ball(name, loc, radii, rot, seg, mat)`, `S.box(name, loc, size, rot, taper, cuts, mat)` | only as input for `fuse`; never ship them bare |
| `S.lathe(name, [(r, z), ...], seg=40, wobble=0, seed=0, smooth_profile=True, thick=0, loc, rot, mat)` | bells, urns, pillars. `thick` makes an open shell |
| `S.extrude(name, outline, path, scale=1, twist=0, ...)` | sweep a 2D outline; `scale` per point tapers |
| `S.plate(name, outline, thick=.012, voxel=None, curl=(0, 0), bevel=.004, wobble=.004, seed, loc, rot, mat)` | hammered armour plate from an (x, z) outline, faces -Y. `curl` = 1/radius around z and x |
| `S.cloth(name, curves, closed=False, res=(96, 40), folds=7, fold_amp=.03, torn=.12, rips=4, holes=0, thick=.012, seed, mat)` | capes, robes, banners: lofted through curves from top to hem |
| `S.chain(name, pts, link=.05, wire=.008, ...)`, `S.rope(name, pts, radius=.015, strands=3)` | along a path |
| `S.nail(name, loc, direction, length=.12, head=.018, bend, seed)` | `loc` = head, `direction` = towards the point |
| `S.wax_drips(name, points, length, radius, seed)`, `S.candle(name, loc, radius, height, drips, seed)` | |
| `S.hand(name, wrist, direction, palm, size=.19, curl=35, spread=8, side=1, thin=1, seed)` | `side` +1 left, -1 right; `curl` 80-95 is a fist. One that holds something: close it round its handle with `characters/grip.py` |
| `S.skull(name, loc, size=.21, yaw, pitch, jaw=True, seed, mat)` | dense, already fused |
| `S.mirror(obj, jitter=.006, scale=.03, seed=7)` | copy to the other side, slightly different |
| `S.place(obj, loc, rot, scale)`, `S.bend(obj, degrees, axis=2, towards=(0,-1,0))`, `S.taper(obj, axis, start, end)`, `S.deform(obj, fn(P, N))`, `S.bend_xz`, `S.solidify(obj, thick, offset)` | deformers |

```python
cape = S.cloth('cape', [neck_line, shoulder_line, back_line, hem_line], res=(120, 60), folds=6, torn=.3, rips=6, holes=4, thick=.02, seed=12, mat=wool)
pauldron = S.plate('pauldron', [(-.17,.1),(-.08,.16),(.08,.16),(.17,.1),(.2,-.05),(0,-.18),(-.2,-.05)], .014, curl=(4.5, 3.5))
```

Cloth advice: one curve per height, all with the same direction (left to right), at least 3 curves. Follow with `K.remesh(c, .0105)`, a light `K.displace(c, .006, 8, 4, seed, 'ridged')` and `K.displace(c, .012, 3, 3, seed, vector=True)`: the vector one removes the machine-made look.

## sculpt (K)

Works on dense meshes (1 cm voxels for cloth and bodies, 4-5 mm for hands, ropes, skulls). `mask` is an array or `fn(P, N) -> 0..1`.

| Function | Notes |
|---|---|
| `K.fuse(objs, voxel=.01, name, smooth_it=1, mat=None)` | union by voxel remesh, consumes the sources. **Anything thinner than 2 voxels disappears** |
| `K.remesh(obj, voxel)`, `K.smooth(obj, it, amount, mask=)` | |
| `K.displace(obj, amp, scale, octaves, seed, kind='fbm', mask, vector=False, stretch=(1,1,1))` | kinds: `fbm ridged billow cells pits`. `scale` = features per metre. `vector=True` bends the whole shape |
| `K.chip(obj, count, size=(.015,.05), depth=.35, seed, mask)` | flat chips on convex edges (stone, bone, wood) |
| `K.dent(obj, count, size, depth, seed, mask)` | hammer marks |
| `K.cut(obj, point, normal)`, `K.boolean(obj, cutters, op='DIFFERENCE')` | cut removes the side the normal points to; cutters are consumed |
| `K.erode(obj, strength=1, scale=1, seed, chips=60)` | the full stone recipe; `scale` 1 = blocks of about 1 m |
| `K.wrinkle(obj, amp, scale, direction, seed)` | skin and leather creases |
| `K.curvature(obj, radius)`, `K.finish(obj, voxel=None)` | `finish` writes the edge / cavity attributes the materials need; `bake` calls it if you did not |

## materials (M)

`M.<preset>(name=None, **over)` or `M.smart(name, preset, **over)`. Presets: `blackened_steel rusted_iron bronze brass leather linen wool bone dead_skin wax wood stone_crypt stone_wet stone_drowned snow`, plus `M.ember(name, color, strength)` for glowing parts (baked to the emissive map).

Useful overrides: `base dark light` (the three tones), `tint tint_amount`, `edge edge_amount`, `dirt_amount`, `grime grime_amount grime_z=(z0, z1)` (mud from below, in metres of the modelled position: for weapons and icons use `grime_amount=0`), `streaks`, `patina patina_amount patina_scale`, `scratches`, `rough metal bump`, `snow=0..1` (snow on upward faces), `detail=3` (finer noise for small props: bells, buckles), `emit emit_strength`.

```python
ox = M.wool('oxblood', base='#431a17', dark='#251110', light='#5a231e', edge='#6e4a3e')
bell = M.bronze('bell', detail=3, patina_amount=.7)
```

Keep `edge` within one or two steps of `light` on cloth, or folds turn into candy stripes.

## bake (B)

```python
P = mg.Parts()
P.add('robe', robe, 1900, bone=['hips', 'spine', 'chest', 'robeF', 'robeB'])   # cloth: only these bones and chains
P.add('helm', helm, 900, bone='head', texel=1.3)                               # armour: rigid on one bone, 30 % more texture
P.add('arms', arms, 1600)                                                      # automatic (heat) weights
P.tag()
lo = B.bake(mg.Parts.load(), 'husk', OUT, size=1024)                           # one mesh, one material, <name>_color/_normal/_orm(/_emissive).png
```

* `Parts.add(name, high, tris, bone=None, low=None, texel=1, voxel=None, cage=None, keep_loose=True, smooth=, power=)`: `high` is an object or a list. `voxel` remeshes the low first (merges layers). `low` supplies your own low mesh.
* `B.bake(parts, name, out_dir, size=1024, ao_samples=48, ao_dist=.6, ao_mul=.65, topdown=.16, color_samples=4, normal_samples=4, ground=False, uv='charts', cone=72, separate=False, keep_high=False)`.
  Parts are pulled apart while baking, so a cape never prints onto the armour under it. AO is computed first, assembled, and also darkens the base colour by `ao_mul`. `topdown` lightens upward faces.
* `B.make_low(high, target_tris, voxel=None, keep_loose=False)`, `B.uv_atlas(low, texel, margin, cone, mode, ao, want=.46)`, `B.cycles(samples)`, `B.vertex_ao(obj)`, `B.gltf_material(mat, images, emit)`.
* **Kits and props**: `B.bake(P, 'props', OUT, separate=True, ground=True)` gives all pieces one atlas and AO of their own; `B.split(lo, pivots=None)` cuts the result into one object per part, named after it. Then `X.static(objs, 'props.glb')`. Build each piece around its own pivot at the world origin.
* Two materials (hero): call `bake` twice with different part lists, then bind both meshes to one armature and pass a list to `X.character`.

## rig (R)

```python
t = R.humanoid(1.86, arm_angle=52, hunch=42, arm_len=1.2, shoulder=.112)       # bone table: a dict, edit it freely
R.add_chain(t, 'cape', 'chest', [(0, .1, 1.5), (0, .2, 1.1), (0, .25, .7)])     # simulated bones cape_1, cape_2
R.add_bone(t, 'jaw', 'head', a, b)
J = lambda b, f=0: R.J(t, b, f)                                                # joint positions: model the mesh around these
arm = R.build(t); R.bind(lo, arm); R.sockets(arm)
```

* Bones: `root hips spine chest neck head`, and with `_L` / `_R`: `clavicle upperarm forearm hand thigh shin foot toe`.
* `R.humanoid(height, arm_angle=40, shoulder=.105, hip=.052, arm_len=1, leg_len=1, hunch=0, head=1)`, `R.rotate(t, bone, pitch, yaw, roll)` turns a bone and all below it in the rest pose.
* `R.bind(lo, arm, rules=None, method='heat', smooth=2, max_inf=4)`: rules come from `Parts.add(bone=...)`; `rules={'part': 'bone'}` overrides them. `None` = heat over all body bones, string = rigid, list = only these bones or chain names.
* `R.sockets(arm, grip=.6, palm=.018, right=dict(loc=, along=, edge=), left=, chest=, head=)`: the default weapon points forward from a hanging fist, cutting edge away from the forearm. `R.socket(arm, name, bone, loc, along, edge)` adds more.

## Animation (A)

```python
walk = A.Clip('walk', 1.2, [(0, {'hips': (4, 7, -2), 'upperarm_L': (-12, 0, -20)}), (.5, {...})], loop=True, base=STANCE,
              gait=dict(stride=1.15, lift=.09, duty=.62), overlap=.07, springs={'*': dict(stiffness=60, damping=8)})
A.write_all(arm, [idle, walk, attack])
```

`Clip(name, seconds, keys, loop=False, base=None, ease='smooth', feet='plant', gait=None, overlap=0, lag=None, breathe=None, noise=0, springs=None, grip=None, stride=None, events=(), seed=0)`; keys are `(t 0..1, pose[, ease])`, and the ease says how the pose **arrives**: `smooth linear in in3 out out3 inout snap back hold`. Bones a key does not name take the value from `base`. Clips are solved and baked at 30 fps, in place; loops close exactly.

**Axes: degrees `(x, y, z[, sweep])`, the same numbers mirror on both sides.**

| Bone | x | y | z |
|---|---|---|---|
| hips, spine, chest, neck, head, any bone without `_L` / `_R` | lean forward | turn to its left | tilt to its left |
| upperarm, forearm, hand, thigh | swing / bend forward | twist (arm: inwards, thigh: outwards) | raise sideways |
| shin | bend the knee | twist | sideways |
| clavicle | shoulder forward | roll | shrug up |
| foot, toe | toes up | turn out | roll out |

* `sweep` (4th number, limbs only) turns the already raised limb about the vertical, + = across the body. **Above shoulder height use `sweep`, not z**: `upperarm_R=(120, 0, 0, -40)` is a wind-up over the right shoulder.
* Arms in the rest pose are at `arm_angle`; `z = -(90 - arm_angle)` hangs them down.
* `hips_pos=(side, forward, up)` in metres.
* `swell_chest=(across, along)` makes a bone and everything it carries grow: 0 = as built, `(.3, -.4)` = a third wider and much lower. For wax that melts and weight that lands. Springs, planted feet and sockets do not know of it, so keep it away from legs that walk.
* Feet stay planted (IK). `foot_L=(side, forward, up, pitch, turn)` moves a planted foot in metres and degrees. `leg_ik=0..1` blends to FK legs (deaths, leaps); `feet='fk'` switches IK off.
* `gait=dict(stride, lift=.1, duty=.6, width=1, heel=35, toe=14)` makes sliding-free feet; stride = game speed x clip length. Run: `duty` .35, `heel` 60. The left foot lands at t = 0, the right one at .5.
* `reach_R=(side, forward, up)` with `reach_w_R=1` puts a hand at a point (body space): the easiest way to direct a weapon. `Clip(elbow=(out, forward, up))` says where the elbow goes; a positive `up` is for a rest pose whose elbow stands above the line from shoulder to hand.
* `grip=-.24`: the left hand holds the weapon 24 cm below the right one; a pose blends it with `grip=0..1`.
* `overlap` = seconds of follow-through from pelvis to hands and head (.03-.05 attacks, .07-.12 loops). `breathe=(degrees, cycles)`, `noise=degrees`.
* `springs={'*': dict(stiffness=70, damping=9, gravity=.35, inertia=.5, wind=(side, fwd, up), flutter=0, collide=0, floor=.05), 'cape': {...}}`; `collide=.17` keeps cloth bones off the legs.
* `events=[dict(type='hit_start', t=.48), dict(type='cancel_window', t=.7, end=1)]`; gaits add their footsteps. **Match the sim**: put the hit at `windup / (windup + active + recover)` of the attack in `src/game/sim/tuning.ts`.
* Helpers: `A.mirror_pose(p, feet='plant')`, `A.blend(a, b, f)`, `A.write(arm, clip)`, `A.play(arm, name, frame)`, `A.rest(arm)`, `A.ground_report(arm, lo, clips)`.

## export (X)

* `X.character(arm, lo, 'husk.glb', clips, quality=90)` (`lo` may be a list), `X.static(objs, path)`.
* `X.events(clips, 'anim-events.json', 'husk', height, triangles)`.
* `X.check(glb, clips=None, height=None, max_tris=None, events_path=None, skinned=True, meshes=1)` reads the file as three.js would (and imports it again): scale, feet at 0, +Z forward, sockets, clip names and lengths, triangles, 4 influences, WebP, no quantisation. It raises with the full list of problems.
* `X.Glb(path)`: small reader (`names`, `pos(node)`, `acc(i)`, `triangles()`).

## preview (V)

* `V.sheet(glb_or_objects, out_png, clips=None, stance='idle', phases=None, yaw=35)`: turnaround, the game view in true 1080p pixels, a zoom, one strip per clip. **A GLB path resets the open file**: call it last.
* `V.lineup(glb_or_objects, out_png)`: kit pieces with labels and a 2 m figure.
* `V.item_icon(obj, out_png, size=256, yaw=30, pitch=18, roll=0)`.
* The light is a neutral stand-in, brighter than the game. Judge silhouette, value groups and poses here; judge final brightness in the game.

## Blender 5.3 pitfalls (all handled in mg)

| Pitfall | Workaround |
|---|---|
| `uv.pack_islands` with `CONVEX` / `CONCAVE` takes 10-115 s for 160 islands | own bitmap packer `B.pack` (about 2 s), `AABB` only as a fallback |
| `ARMATURE_AUTO` returns `FINISHED` with **zero weights** on layered or hollow meshes | own heat solver in `R.bind` |
| `uv.unwrap` leaves closed or knotted charts as full-size default triangles, silently | `_uv_bad` finds them, splits, then projects |
| Booleans and joins add an **empty material slot**; faces on it render black | `mg.set_mat`; `bake` refuses empty slots |
| Importing a GLB fails with `KeyError: "Iridescence Factor"` when a hand-made "glTF Material Output" group exists | create the group with the add-on's own `create_settings_group` |
| `view_layer.objects` contains `None` right after removing objects | `view_layer.update()` before iterating |
| `action.fcurves` is gone | `action.layers.new().strips.new(type='KEYFRAME').channelbag(slot, ensure=True).fcurves` |
| An action needs its slot: `animation_data.action_slot = action.slots[0]` | `A.play` |
| The exporter **drops all actions without a word** when the armature never had `animation_data` | `X.character` plays every clip once first; `X.check` compares the clip names |
| `Material.use_nodes = True` warns (removed in 6.0) | check `mat.node_tree` first |
| Noise output is now `Factor`, Mix has 10 inputs with equal names | address sockets by index |
| `RenderSettings.engine` lists only Eevee until the Cycles add-on is touched; the device resets with `--factory-startup` | `B.cycles()` |
| The glTF importer adds an `Icosphere` bone shape | ignored by `sheet` and `check` |
| Exporter warning "More than one shader node tex image used" | harmless: AO and roughness/metal share one image |
