// Rebuilds the architecture kit: node tools/blender/env/arch.mjs [stage ...] [--force]
// Stages, in order: tex (stones and floors), ground (terrain sets, rock), pack (atlases), glb, check. Pictures on request:
// sheet, places. Sculpts are cached in artifacts/art/arch/tex; --force cuts them again (about 8 minutes on a quiet machine).
// The heavy steps go through the machine queue one by one, each far below its time limit. Nothing uses the GPU.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const TEX = join(ROOT, 'artifacts/art/arch/tex');
const PYTHON = '/Applications/Blender.app/Contents/Resources/5.3/python/bin/python3.13';
const BLENDER = '/opt/homebrew/bin/blender';
const QUEUE = [process.execPath, 'scripts/slot.mjs', 'blender', '1', '--max', '240', '--'];

const args = process.argv.slice(2);
const force = args.includes('--force');
const wanted = args.filter((a) => !a.startsWith('-'));
const on = (stage) => (wanted.length ? wanted.includes(stage) : !['sheet', 'places'].includes(stage));

function run(cmd) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd: ROOT, stdio: 'inherit', env: { ...process.env, OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '2', VECLIB_MAXIMUM_THREADS: '2' } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const py = (script, ...a) => run([...QUEUE, PYTHON, join(HERE, script), ...a]);
const blender = (script, ...a) => run([...QUEUE, BLENDER, '-b', '--factory-startup', '--python-exit-code', '1', '--python', join(HERE, script), '--', ...a]);
/** Sculpts that have to be cut, a few per job. */
const stale = (names, file = (n) => `${n}.npz`) => names.filter((n) => force || !existsSync(join(TEX, file(n))));

if (on('tex')) {
  const groups = [['floor_tile_a', 'floor_tile_b'], ['floor_tile_c', 'floor_tile_d'], ['floor_slab_a', 'floor_slab_b', 'floor_slab_c', 'floor_slab_d'], ['floor_cobble_a', 'floor_cobble_b'],
    ['floor_medallion', 'floor_tomb', 'floor_grate', 'floor_border'], ['arena_center'], ['slab', 'dark', 'rubble', 'fracture'], ['block'], ['drum', 'roll', 'cope', 'nailhead', 'band', 'bronze', 'tread', 'riser', 'plank', 'iron', 'plate', 'wax']];
  const probe = { slab: 'slab0', block: 'blockA0', drum: 'drum0', tread: 'tread0', riser: 'riser0', plank: 'plank0', iron: 'iron0' };
  for (const g of groups) {
    const need = stale(g.map((n) => probe[n] ?? n));
    if (need.length) py('arch_tex.py', ...g);
  }
}
if (on('ground')) for (const n of stale(['snow_trampled', 'snow_drift', 'earth_frozen', 'stone_wet_dark', 'rock', 'cliff', 'snow_soft'])) py('arch_ground.py', n);
if (on('pack')) py('arch_tex.py', '--pack');
if (on('glb')) py('arch.py', 'glb');
if (on('check')) run([PYTHON, join(HERE, 'arch.py'), 'check']);
if (on('sheet')) { blender('arch.py', 'sheet', 'floors', 'arena', 'walls'); blender('arch.py', 'sheet', 'openings', 'carved', 'earth'); }
if (on('places')) for (const zone of ['snow', 'crypt', 'boss']) for (const view of ['', 'far']) blender('preview_scene.py', zone, ...(view ? [view] : []));
