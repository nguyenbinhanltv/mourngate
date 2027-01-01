"""Rebuild the props kit, a few pieces per Blender job:  python3 tools/blender/env/props_all.py [all | missing | names...] [--no-assemble]"""
import pathlib
import re
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
WORK = ROOT / 'artifacts/art/props'
BL = ['node', 'scripts/slot.mjs', 'blender', '1', '--max', '240', '--', '/opt/homebrew/bin/blender', '-b', '--factory-startup', '--python-exit-code', '1', '--python', str(HERE / 'props.py'), '--']


def job(*a):
    (WORK / 'logs').mkdir(parents=True, exist_ok=True)
    t = time.time()
    with open(WORK / 'logs' / f'{"_".join(a[:2])}.txt', 'w') as f:
        r = subprocess.run(BL + list(a), cwd=ROOT, stdout=f, stderr=subprocess.STDOUT).returncode
    print(f'{time.strftime("%H:%M:%S")} {" ".join(a)[:80]}: exit {r}, {time.time() - t:.0f} s', flush=True)
    return r


def registered():
    out = []
    for f in ('props_stone', 'props_craft', 'props_organic', 'props_vault'):
        out += re.findall(r"^@piece\('(\w+)'", (HERE / f'{f}.py').read_text(), re.M)
    return out


if __name__ == '__main__':
    a = [x for x in sys.argv[1:] if not x.startswith('--')] or ['all']
    names = registered()
    if a == ['missing']:
        names = [n for n in names if not (WORK / f'bake/{n}.blend').exists()]
    elif a != ['all']:
        names = a
    step = next((int(x[7:]) for x in sys.argv if x.startswith('--step=')), 4)
    bad = []
    todo = [names[i:i + step] for i in range(0, len(names), step)]
    while todo:                                                           # a batch that fails or runs out of time is halved, then tried alone once
        b = todo.pop(0)
        t = time.time()
        if job('build', *b):
            left = [n for n in b if not (WORK / f'bake/{n}.blend').exists() or (WORK / f'bake/{n}.blend').stat().st_mtime < t]
            if len(b) > 1:
                todo[:0] = [x for x in (left[:len(left) // 2], left[len(left) // 2:]) if x]
            else:
                bad += left
    if '--no-assemble' not in sys.argv:
        job('assemble')
        job('assemble-vault')
    print('failed:', bad)
    sys.exit(1 if bad else 0)
