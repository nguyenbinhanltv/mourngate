// How much of what strikes the hero comes from outside the picture (docs/rounds/queue.md, round 19).
// pnpm exec tsx tests/unseen-report.ts [--runs 24] [--from 1] [--old]
// --old lets everybody strike from anywhere, as before SIGHT.
// The picture is the one of the game: the hero in the middle, 16 to 9 and zoom 1 unless told otherwise. Somebody is seen when his chest is in it.
import { Vector3 } from 'three/webgpu';
import { Ev } from '@/game/core/events';
import { EnemyState, Life, Tier } from '@/game/core/ids';
import { CAMERA, IsoCamera } from '@/game/render/camera';
import { ENEMIES, SIGHT } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { Play } from './sim-play';
import { typicalHero } from './systems-balance-model';

const opt = (k: string, d: number): number => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : Number(process.argv[i + 1]); };
const rig = new IsoCamera();
// --aspect 1.333  the shape of the screen, width by height; --zoom 0.75  as far in as the wheel goes
const shape = opt('aspect', CAMERA.shape);
rig.setSize(shape * 720, 720);
for (let i = 0; i < 10; i++) rig.zoomBy(Math.sign(opt('zoom', 1) - 1) * Math.min(1, Math.max(0, Math.abs(opt('zoom', 1) - 1) / 0.075 - i)));
/** As in views.ts. */
const ELITE_REACH = 13;
const at = new Vector3();
/** Outside the picture, or behind the bar of the skills and the two globes. */
const hidden = (x: number, y: number, z: number): boolean => {
  at.set(x, y, z).project(rig.camera);
  // The HUD keeps its size in a screen of 4 to 3, and is as wide as the same share of it from there on.
  return Math.abs(at.x) > 1 || Math.abs(at.y) > 1 || (at.y < -1 + 0.32 * Math.min(1, shape / CAMERA.narrowest) && Math.abs(at.x) < (0.45 * CAMERA.shape) / Math.max(shape, CAMERA.narrowest));
};
if (process.argv.includes('--old')) Object.assign(SIGHT, { up: 1e3, down: 1e3, side: 1e3, lean: 0 });

const all = { kills: 0, attacks: 0, unseen: 0, hits: 0, hitsUnseen: 0, damage: 0, damageUnseen: 0, deaths: 0, deathsUnseen: 0, seconds: 0 };
/** Casters within 14 m: how long they were awake, and how often they changed between coming, strafing and backing off. */
const pace = { seconds: 0, turns: 0 };
const MOVES: readonly number[] = [EnemyState.Chase, EnemyState.Strafe, EnemyState.Flee];
const per: Record<string, { attacks: number; unseen: number; hits: number; hitsUnseen: number }> = {};
const runs = opt('runs', 24);
const from = opt('from', 1);
for (let k = 0; k < runs; k++) {
  const seed = from + k;
  const classId = k % 2;
  const [kind, level, tier] = ([['dungeon', 1, 0], ['dungeon', 15, 2], ['campaign', 1, 0], ['waves', 10, 1]] as const)[k >> 1 & 3]!;
  const p = new Play({ kind, classId, tier, seed, profile: level > 1 ? typicalHero(level, classId, tier, seed, 0).profile : undefined });
  const begun = new Map<number, { name: string; out: boolean }>();
  let last = false;
  const was = new Map<number, number>();
  const look = (w: World): void => {
    const e = w.enemies;
    const h = w.hero;
    let want: number = CAMERA.framing.normal;
    if (w.boss >= 0) want = CAMERA.framing.boss;
    else for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.tier[i]! >= Tier.Elite && Math.hypot(e.x[i]! - h.x, e.z[i]! - h.z) < ELITE_REACH) want = CAMERA.framing.elite;
    rig.setFraming(want);
    rig.update(h.x, h.z, 0, 0, 1 / 60);
    Object.assign(w.view, { narrow: rig.narrow, near: rig.near });
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive || !ENEMIES[e.type[i]!]!.keepMin || !MOVES.includes(e.state[i]!) || Math.hypot(e.x[i]! - h.x, e.z[i]! - h.z) > 14) { was.delete(i); continue; }
      pace.seconds += 1 / 60;
      if (was.has(i) && was.get(i) !== e.state[i]) pace.turns++;
      was.set(i, e.state[i]!);
    }
    for (let i = 0; i < w.events.count; i++) {
      const v = w.events.items[i]!;
      if (v.type === Ev.EnemyAttack) {
        const def = ENEMIES[e.type[v.a]!]!;
        const name = `${def.id} ${def.attacks[v.b]?.id ?? v.b}`;
        const out = hidden(e.x[v.a]!, Math.min(1, def.height * 0.6), e.z[v.a]!);
        const row = (per[name] ??= { attacks: 0, unseen: 0, hits: 0, hitsUnseen: 0 });
        row.attacks++; all.attacks++;
        if (out) { row.unseen++; all.unseen++; }
        begun.set(v.a, { name, out });
      } else if (v.type === Ev.HeroHit && v.a >= 0) {
        const s = begun.get(v.a);
        last = !!s?.out;
        all.hits++; all.damage += v.v;
        if (s) per[s.name]!.hits++;
        if (s?.out) { all.hitsUnseen++; all.damageUnseen += v.v; per[s.name]!.hitsUnseen++; }
      } else if (v.type === Ev.HeroDeath) { all.deaths++; if (last) all.deathsUnseen++; }
    }
  };
  p.until(() => p.gone, 240, look);
  all.seconds += p.w.time;
  all.kills += p.w.run.kills;
}
console.log(Object.entries(all).map(([k, v]) => `${k} ${Math.round(v)}`).join(', '), `| casters turn ${(pace.turns / pace.seconds * 60).toFixed(1)} times a minute`);
console.table(Object.fromEntries(Object.entries(per).filter(([, r]) => r.unseen || r.hitsUnseen).map(([n, r]) => [n, r])));
