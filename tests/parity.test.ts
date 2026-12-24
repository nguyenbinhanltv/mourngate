import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CAMERA, IsoCamera } from '@/game/render/camera';
import { ProjectileKind, Slot } from '@/game/core/ids';
import { BOSS, COMBAT, ENEMIES, HERO, SKILLS } from '@/game/sim/tuning';

/** The numbers in the code against docs/reference-manifest.json: a target changes there first. */
interface Target { id: string; target: unknown; acceptance: { min?: number; max?: number } }
const manifest = JSON.parse(readFileSync('docs/reference-manifest.json', 'utf8')) as Record<string, Target[]>;
const all = new Map<string, Target>();
for (const part of [manifest.camera, manifest.combat, manifest.mechanics, manifest.world]) for (const t of part!) all.set(t.id, t);
const goal = <T>(id: string): T => {
  const t = all.get(id);
  if (!t) throw new Error(`no target ${id}`);
  return t.target as T;
};
const within = (id: string, value: number): void => {
  const a = all.get(id)?.acceptance;
  if (a?.min === undefined || a.max === undefined) throw new Error(`${id} has no range`);
  expect(value, id).toBeGreaterThanOrEqual(a.min);
  expect(value, id).toBeLessThanOrEqual(a.max);
};

const W = 1280;
const H = 720;
const DT = 1 / 120;
const make = (): IsoCamera => {
  const cam = new IsoCamera();
  cam.setSize(W, H);
  cam.snap(0, 0);
  return cam;
};
const at = { x: 0, y: 0, visible: false };
const yOf = (cam: IsoCamera, y = 0): number => { cam.worldToScreen(0, y, 0, at); return at.y; };

describe('camera', () => {
  it('frames the hero like the reference', () => {
    const cam = make();
    const feet = yOf(cam);
    cam.worldToScreen(0, 0, 0, at);
    expect(at.x / W).toBeCloseTo(0.5, 3);
    expect((feet / H) * 100).toBeGreaterThan(46.3);
    expect((feet / H) * 100).toBeLessThan(47.7);
    within('hero-height-screen', ((feet - yOf(cam, 2.05)) / H) * 100);
    expect(CAMERA.pitchDeg).toBe(goal('cam-pitch'));
    expect(CAMERA.fovDeg).toBe(goal('cam-fov'));
  });

  it('scrolls the ground at the measured run speed', () => {
    const cam = make();
    cam.worldToScreen(1, 0, 0, at);
    within('run-speed', (at.x - W / 2) * HERO.moveSpeed);
  });

  it('shakes with the four measured strengths', () => {
    for (const level of [1, 2, 3, 4]) {
      const cam = make();
      const rest = yOf(cam);
      let peak = 0;
      cam.shake(level);
      for (let t = 0; t < 1.2; t += DT) {
        cam.update(0, 0, 0, 0, DT);
        peak = Math.max(peak, (Math.abs(yOf(cam) - rest) / H) * 100);
      }
      within(`shake-l${level}`, peak);
    }
  });

  it('pulls back for a boss quickly and returns slowly', () => {
    const cam = make();
    const dist = (): number => cam.camera.position.y / Math.sin((CAMERA.pitchDeg * Math.PI) / 180) / CAMERA.distance;
    cam.setFraming(CAMERA.framing.boss);
    let t = 0;
    while (dist() < 1 + (CAMERA.framing.boss - 1) * 0.95) { cam.update(0, 0, 0, 0, DT); t += DT; }
    within('zoom-boss-out-time', t);
    for (let k = 0; k < 400; k++) cam.update(0, 0, 0, 0, DT);
    expect(dist()).toBeCloseTo(goal<number>('zoom-boss'), 2);
    cam.setFraming(CAMERA.framing.normal);
    t = 0;
    while (dist() > 1 + (CAMERA.framing.boss - 1) * 0.02) { cam.update(0, 0, 0, 0, DT); t += DT; }
    within('zoom-boss-in-time', t);
    within('zoom-arena-step', CAMERA.framing.elite);
    expect(CAMERA.framing.camp).toBe(goal('zoom-town'));
  });

  it('follows a run rigidly and catches up with a blink without overshoot', () => {
    const cam = make();
    let x = 0;
    for (let k = 0; k < 60; k++) {
      x += HERO.moveSpeed * DT * 2;
      cam.update(x, 0, 0, 0, DT * 2);
      expect(cam.camera.position.x).toBeCloseTo(x, 4);
    }
    const goalX = x + 5;
    let t = 0;
    cam.update(goalX, 0, 0, 0, DT);
    while (Math.abs(cam.camera.position.x - goalX) > 0.1 && t < 2) {
      cam.update(goalX, 0, 0, 0, DT);
      expect(cam.camera.position.x).toBeLessThanOrEqual(goalX + 1e-6);
      t += DT;
    }
    within('cam-leap-catchup', t);
  });
});

describe('combat numbers', () => {
  const hero = SKILLS[0]!;
  it('match the measured timings', () => {
    expect(hero[Slot.Basic]!.steps[0]!.windup * 1000).toBeCloseTo(goal<number>('basic-windup'), 0);
    expect(hero[Slot.Core]!.steps[0]!.windup * 1000).toBeCloseTo(goal<number>('core-windup'), 0);
    const core = hero[Slot.Core]!.steps[0]!;
    expect(Math.abs((core.windup + core.active + core.recover) * 1000 - goal<number>('core-cadence'))).toBeLessThanOrEqual(20);
    expect(hero[Slot.Ultimate]!.steps[0]!.windup * 1000).toBeCloseTo(goal<{ impact: number }>('leap-timeline').impact, 0);
    within('evade-distance', HERO.evadeDistance);
    expect(HERO.evadeTime * 1000).toBeCloseTo(goal<number>('evade-time'), 0);
    // The curve speeds up and slows down linearly, so its peak is distance / (time minus half of both ramps).
    const peak = HERO.evadeDistance / (HERO.evadeTime * (1 - (HERO.evadeIn + HERO.evadeOut) / 2));
    expect(Math.abs(peak / HERO.moveSpeed - goal<number>('evade-speed-ratio'))).toBeLessThanOrEqual(0.1);
    expect(COMBAT.corpseTime).toBe(goal('corpse-life'));
  });

  it('keep impact in the picture, not in frozen time', () => {
    const stop = goal<{ light: number; medium: number; heavy: number; boss: number }>('hitstop-target');
    for (const k of ['light', 'medium', 'heavy', 'boss'] as const) expect(COMBAT.hitstop[k] * 1000).toBeCloseTo(stop[k], 0);
    expect(hero[Slot.Core]!.steps[0]!.shake).toBe(1);
    expect(hero[Slot.Ultimate]!.steps[0]!.shake).toBe(4);
  });

  it('size the enemies against the hero', () => {
    const h = goal<Record<string, number>>('world-enemy-heights');
    for (const def of Object.values(ENEMIES)) if (h[def.id] !== undefined) expect(def.height, def.id).toBe(h[def.id]);
    expect(ENEMIES[4]!.height).toBe(goal<{ height: number }>('world-boss-size').height);
    expect(BOSS.phases.map((p) => Math.round(p * 100))).toEqual(goal('boss-phases'));
    within('boss-stagger', BOSS.staggerSeconds);
  });

  it('keep enemy missiles dodgeable', () => {
    for (const def of Object.values(ENEMIES)) for (const a of def.attacks) if (a.p.projectile !== undefined && a.p.projectile !== ProjectileKind.FrostShard) within('projectile-speed-enemy', a.p.speed!);
    for (const def of Object.values(ENEMIES)) expect(def.speed, def.id).toBeLessThan(HERO.moveSpeed);
  });
});
