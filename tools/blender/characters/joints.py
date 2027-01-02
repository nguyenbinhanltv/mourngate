"""How far the joints of the right arm turn, in degrees, in every clip of a hero: the smallest and the largest value of all frames. Writes no file.

  node scripts/slot.mjs blender 1 -- blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/joints.py -- penitent [run walk ...]

  elbow   0 straight                                     a real one: 0 to 145
  turn    of the forearm, 0 with the thumb on the side of the biceps, + palm up, - palm down    about 80 each way
  dev     of the wrist, + towards the thumb, - towards the little finger                        about +20 to -30
  flex    of the wrist, up and down                                                             about 70 each way
A star marks a clip that goes further than a real arm."""
import importlib, json, math, pathlib, sys
sys.path[:0] = [str(pathlib.Path(__file__).parent), str(pathlib.Path(__file__).parent.parent)]
import bpy
from mathutils import Matrix, Vector

LIMITS = {'elbow': (0, 145), 'turn': (-80, 80), 'dev': (-30, 20), 'flex': (-70, 70)}


def measure(A, arm, name):
    """One dict of degrees per frame."""
    S0 = Matrix(json.loads(arm['mg_sockets'])['Socket_RightHand']['matrix'])
    b, out = arm.data.bones, []
    along = lambda M: (M.to_3x3() @ Vector((0, 1, 0))).normalized()
    for f in range(int(bpy.data.actions[name].frame_range[1]) + 1):
        A.play(arm, name, f)
        bpy.context.view_layer.update()
        P = {k: arm.pose.bones[k].matrix for k in ('upperarm_R', 'forearm_R', 'hand_R')}
        up, fo, ha = (along(P[k]) for k in P)
        thumb = ((P['hand_R'] @ b['hand_R'].matrix_local.inverted() @ S0).to_3x3() @ Vector((0, 0, 1))).normalized()
        biceps = fo * up.dot(fo) - up                                     # away from the point of the elbow
        d = {'elbow': math.degrees(up.angle(fo))}
        if biceps.length > .05:                                           # a straight arm does not say where its elbow points
            u, t = biceps.normalized(), ha.rotation_difference(fo) @ thumb
            d['turn'] = math.degrees(math.atan2(u.cross(t).dot(fo), u.dot(t)))
        palm = ha.cross(thumb).normalized()
        d['dev'] = -math.degrees(math.atan2(fo.dot(palm.cross(ha)), fo.dot(ha)))
        d['flex'] = -math.degrees(math.atan2(fo.dot(palm), fo.dot(ha)))
        out.append(d)
    return out


if __name__ == '__main__':
    hero, *only = sys.argv[sys.argv.index('--') + 1:]
    H, AN = importlib.import_module(hero), importlib.import_module(hero + '_anim')
    bpy.ops.wm.open_mainfile(filepath=str(H.WORK / 'rig.blend'))
    arm = bpy.data.objects['Rig']
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    clips = AN.clips()
    AN.write_all(arm, clips)
    for c in clips:
        if only and c.name not in only:
            continue
        fr, line, bad = measure(H.A, arm, c.name), '', False
        for k, (lo, hi) in LIMITS.items():
            v = [d[k] for d in fr if k in d] or [0]
            bad |= min(v) < lo - .5 or max(v) > hi + .5
            line += f'  {k} {min(v):5.0f} {max(v):4.0f}'
        print(f'joints {"*" if bad else " "} {c.name:10}{line}')
