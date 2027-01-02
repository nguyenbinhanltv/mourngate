import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Color, Group } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Ev, HitFlag } from '@/game/core/events';
import { DamageType, EnemyType } from '@/game/core/ids';
import type { Stage } from '@/game/render/types';
import type { World } from '@/game/sim/world';
import { parseSave } from '@/game/systems/save';
import { createProfile } from '@/game/systems/profile';
import { E, type EmitSpec } from '@/game/vfx/particles';
import { PRESETS } from '@/game/vfx/presets';
import { rng } from '@/game/vfx/shared';
import { createVfx, type VfxSystem } from '@/game/vfx/system';
import { arena, dummy } from './sim-arena';

const DT = 1 / 60;
const open: VfxSystem[] = [];
afterEach(() => {
  open.splice(0).forEach((v) => v.dispose());
  vi.restoreAllMocks();
});

type Mark = [kind: string, ...where: number[]];
/** The effects without a picture, and what of them reached the particles and the ground. */
function bench(blood: boolean): { vfx: VfxSystem; drops: { spec: EmitSpec; rest: number[] }[]; marks: Mark[] } {
  const marks: Mark[] = [];
  const vfx = createVfx({ layers: { fx: new Group() }, lights: { flash: () => undefined } } as unknown as Stage, { decal: (...mark) => marks.push(mark) });
  open.push(vfx);
  vfx.setBlood(blood);
  const drops: { spec: EmitSpec; rest: number[] }[] = [];
  const real = vfx.particles.emit.bind(vfx.particles);
  vi.spyOn(vfx.particles, 'emit').mockImplementation((spec, ...rest) => {
    drops.push({ spec, rest });
    real(spec, ...rest);
  });
  rng.reseed(7);
  return { vfx, drops, marks };
}

/** Much more red than anything else. Light of its own is no blood: fire, and the life that a potion gives back. */
const red = ({ batch, c0 }: Pick<EmitSpec, 'batch' | 'c0'>): boolean => batch === 'matter' && c0[0] > 4 * c0[1] && c0[0] > 4 * c0[2];

/** Every effect there is, and the blows and deaths of a fight. */
function everything(w: World, vfx: VfxSystem): void {
  for (const { id } of PRESETS) {
    vfx.play(id, { radius: 3, power: 1.2 });
    for (let k = 0; k < 30; k++) vfx.update(w, 0.1);
  }
  for (const type of Object.values(EnemyType)) {
    const i = dummy(w, 2, 0);
    w.enemies.type[i] = type;
    for (const damage of Object.values(DamageType)) w.events.push(Ev.EnemyHit, i, damage, 2, 0, 1, 0, 50, 0, HitFlag.Heavy);
    w.events.push(Ev.EnemyDeath, i, type, 2, 0, 1, 0, 1, 0, HitFlag.Crit);
    vfx.onEvents(w);
    w.events.clear();
    vfx.update(w, DT);
  }
  w.events.push(Ev.HeroHit, 0, DamageType.Physical, 0, 0, 1, 0, 30, 0, HitFlag.Heavy);
  w.events.push(Ev.HeroDeath, 0, 0, 0, 0, 0, 1, 0, 0, 0);
  vfx.onEvents(w);
  w.events.clear();
  for (let k = 0; k < 30; k++) vfx.update(w, 0.1);
}

describe('without blood', () => {
  it('nothing red flies and no blood stays on the ground, in any effect and any fight', () => {
    const wet = bench(true);
    everything(arena(), wet.vfx);
    expect(wet.drops.filter(({ spec }) => red(spec)).length).toBeGreaterThan(30);
    expect(wet.marks.filter(([kind]) => kind === 'blood').length).toBeGreaterThan(5);
    const dry = bench(false);
    everything(arena(), dry.vfx);
    expect(dry.drops.filter(({ spec }) => red(spec) || spec.dry)).toEqual([]);
    expect(dry.marks.filter(([kind]) => kind === 'blood')).toEqual([]);
  });

  it('the same flies as far, as fast and as often, and the marks lie where they lay', () => {
    const runs = [true, false].map((blood) => {
      const b = bench(blood);
      everything(arena(), b.vfx);
      return b;
    });
    const [wet, dry] = runs as [(typeof runs)[0], (typeof runs)[0]];
    expect(dry.drops.map((d) => d.rest)).toEqual(wet.drops.map((d) => d.rest));
    expect(dry.drops.map((d) => d.spec)).toEqual(wet.drops.map((d) => d.spec.dry ?? d.spec));
    expect(dry.marks).toEqual(wet.marks.map(([kind, ...where]) => [kind === 'blood' ? 'tallow' : kind, ...where]));
    for (const spec of new Set(wet.drops.map((d) => d.spec))) {
      if (!spec.dry) continue;
      const { c0, c1, dry: other, ...how } = spec;
      expect(other).toEqual({ ...how, c0: expect.anything(), c1: expect.anything() });
      // Ash and wax are pale: the burst must not sink into the floor.
      expect(other!.c0[1]).toBeGreaterThan(c0[1] + 0.3);
      expect(other!.c1).not.toEqual(c1);
    }
  });

  it('turns over in the middle of a fight', () => {
    const { vfx, drops, marks } = bench(true);
    const w = arena();
    const flying = (): EmitSpec[] => {
      drops.length = 0;
      vfx.play('bloodburst', { power: 1 });
      vfx.update(w, DT);
      return [...new Set(drops.map((d) => d.spec))];
    };
    expect(flying()).toEqual([E.gore, E.blood, E.bone]);
    expect([vfx.setBlood(false), vfx.setBlood(false)]).toEqual([true, false]);
    expect(flying()).toEqual([E.gore.dry, E.blood.dry, E.bone]);
    expect(vfx.setBlood(true)).toBe(true);
    expect(flying()).toEqual([E.gore, E.blood, E.bone]);
    expect(marks.map(([kind]) => kind)).toEqual(['blood', 'tallow', 'blood']);
  });

  it('is a promise that new effects cannot break: no matter as red as blood without something to take its place', () => {
    for (const spec of Object.values<EmitSpec>(E)) expect(red(spec)).toBe(spec.dry !== undefined);
    const dir = join(import.meta.dirname, '../src/game/vfx');
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))) {
      const text = readFileSync(join(dir, file), 'utf8');
      for (const [, hex] of text.matchAll(/\bmatter\([\w.]+, \{ c0: 0x([0-9a-f]{6})/g)) {
        const c0 = new Color(Number(`0x${hex}`)).toArray() as [number, number, number];
        expect(red({ batch: 'matter', c0 }), `${file}: ${hex}`).toBe(false);
      }
      // Past the host nobody asks about the switch.
      expect(text, file).not.toMatch(/particles\.emit\(E\.(gore|blood)/);
    }
  });
});

it('blood is there for everybody who has not turned it off, and the save keeps the switch', () => {
  const p = createProfile();
  expect(p.settings.blood).toBe(true);
  p.settings.blood = false;
  expect(parseSave(JSON.stringify(p))!.settings.blood).toBe(false);
  const { blood, ...older } = p.settings;
  expect(blood).toBe(false);
  for (const settings of [older, { ...older, blood: 'no' }]) expect(parseSave(JSON.stringify({ ...p, settings }))!.settings.blood).toBe(true);
});
