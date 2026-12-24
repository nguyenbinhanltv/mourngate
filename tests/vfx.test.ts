import { readFileSync, readdirSync } from 'node:fs';
import { Group } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { CUES } from '@/game/audio/cues';
import { Ev } from '@/game/core/events';
import { ClassId, DamageType, EnemyType, Slot } from '@/game/core/ids';
import type { Stage } from '@/game/render/types';
import { BOSS_AI, SKILLS } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { createProfile } from '@/game/systems/profile';
import { parseSave } from '@/game/systems/save';
import { SKILL_TREES, allocateSkill } from '@/game/systems/skill-tree';
import { ICON_IDS } from '@/game/ui/icons';
import { contactOf } from '@/game/vfx/particles';
import { PRESETS } from '@/game/vfx/presets';
import { BELL_MOUTH } from '@/game/vfx/presets/bosstoll';
import { RING_SIZE } from '@/game/vfx/presets/footring';
import { liveResources } from '@/game/vfx/shared';
import { createVfx, HEAVY_BUDGET, type VfxSystem } from '@/game/vfx/system';
import { arena, input, press, run } from './sim-arena';

const presetIds = new Set(PRESETS.map((p) => p.id));
const DT = 1 / 60;

/** Only what the effects touch: a parent group and the light pool. */
function bench(): { vfx: VfxSystem; fx: Group; shown(id: string): number } {
  const fx = new Group();
  const vfx = createVfx({ layers: { fx }, lights: { flash: () => undefined } } as unknown as Stage);
  open.push(vfx);
  return { vfx, fx, shown: (id) => fx.children.filter((o) => o.name === id).length };
}
const open: VfxSystem[] = [];
afterEach(() => open.splice(0).forEach((v) => v.dispose()));

/** Steps the sim and hands its events to the effects, like the game loop. */
function play(w: World, vfx: VfxSystem, steps: number, slot?: number): void {
  for (let k = 1; k <= steps; k++) {
    // `run` clears the events, so they are replayed into the world for the effects.
    const log = run(w, k === 1 && slot !== undefined ? press(slot) : input(), 1);
    for (const e of log) w.events.push(e.type, e.a, e.b, e.x, e.z, e.dx, e.dz, e.v, e.w, e.flags);
    vfx.onEvents(w);
    w.events.clear();
    vfx.update(w, DT);
  }
}

describe('skill ids', () => {
  it('lead to an effect, an icon and sounds for every skill', () => {
    const cues = new Set(CUES.map((c) => c.id));
    for (const skills of Object.values(SKILLS)) {
      for (const { id, slot } of skills) {
        if (slot === Slot.Evade) continue;
        expect(presetIds, id).toContain(id);
        expect(ICON_IDS, id).toContain(id);
        if (id !== 'penance') expect(cues, id).toContain(`skill.${id}.cast`);
      }
    }
  });

  it('are not part of a save, so a hero who learned the ultimate under its old id keeps it', () => {
    const p = { ...createProfile('Old'), classId: ClassId.Rimebinder, level: 50, tierUnlocked: 4 };
    for (const n of SKILL_TREES[ClassId.Rimebinder]!) if (n.kind === 'hub' || n.section === 0) while (allocateSkill(p, n.id));
    const ranks = p.skills[ClassId.Rimebinder]!;
    expect(ranks.ultimate).toBeGreaterThan(0);
    const now = parseSave(JSON.stringify(p))!;
    expect(now.skills[ClassId.Rimebinder]).toEqual(ranks);
    const first = parseSave(JSON.stringify({ ...p, version: 1, equipped: [], paragon: [], skills: ranks }))!;
    expect(first.skills[ClassId.Rimebinder]).toEqual(ranks);
  });
});

describe('colour families', () => {
  it('keep red-orange out of everything the hero does', () => {
    const enemy = new Set(['slamcrack', 'chainline', 'cindermeteor', 'bosstoll', 'frostbomb', 'volatileorb', 'lightningmark', 'poisonpool', 'waxsplash', 'live-projectiles']);
    for (const file of readdirSync('src/game/vfx/presets')) {
      const id = file.replace('.ts', '');
      if (!enemy.has(id)) expect(readFileSync(`src/game/vfx/presets/${file}`, 'utf8'), id).not.toMatch(/\bDANGER\b|\.danger/);
    }
  });

  it('give every damage type a contact flash of its own family', () => {
    const [fire, frost, shadow] = [DamageType.Fire, DamageType.Frost, DamageType.Shadow].map(contactOf);
    expect(new Set([fire!.star, frost!.star, shadow!.star]).size).toBe(3);
    // Linear rgb: gold has the most red, frost and shadow the most blue.
    expect(fire!.ring.mid[0]).toBeGreaterThan(fire!.ring.mid[2]);
    expect(frost!.ring.mid[2]).toBeGreaterThan(frost!.ring.mid[0]);
    expect(shadow!.ring.mid[2]).toBeGreaterThan(shadow!.ring.mid[0]);
  });
});

describe('effect system', () => {
  it('draws the foot ring at its real size', () => {
    const { fx } = bench();
    const ring = fx.children.find((o) => o.name === 'footring')!;
    expect((ring.userData.fx as { x: number }).x).toBe(0);
    expect((ring.children[0]!.userData.fx2 as { x: number }).x).toBe(RING_SIZE);
  });

  it('shows the foot ring through bodies only while they stand between hero and camera', () => {
    const { vfx, fx } = bench();
    const w = arena();
    const shown = (): number => (fx.children.find((o) => o.name === 'footring')!.userData.fx as { x: number }).x;
    const e = w.enemies;
    const settle = (): void => { for (let k = 0; k < 60; k++) vfx.update(w, DT); };
    const put = (x: number, z: number): void => {
      e.life[0] = 1; e.type[0] = EnemyType.Hauler; e.scale[0] = 1; e.radius[0] = 0.85; e.x[0] = x; e.z[0] = z;
    };
    put(0, -1.5);
    settle();
    expect(shown()).toBeLessThan(0.01);
    put(0.2, 1.5);
    settle();
    expect(shown()).toBeGreaterThan(0.5);
    put(3, 1.5);
    settle();
    expect(shown()).toBeLessThan(0.01);
  });

  it('plays the ultimate from its cast to the end of the storm and then lets go', () => {
    const { vfx, shown } = bench();
    const w = arena({ classId: ClassId.Rimebinder });
    const storm = SKILLS[ClassId.Rimebinder]!.find((s) => s.slot === Slot.Ultimate)!;
    play(w, vfx, 3, Slot.Ultimate);
    expect(shown(storm.id)).toBe(1);
    play(w, vfx, Math.round(storm.p.duration! / DT));
    expect(shown(storm.id)).toBe(1);
    play(w, vfx, Math.round(3 / DT));
    expect(shown(storm.id)).toBe(0);
    expect(vfx.heavy).toBe(0);
  });

  it('never runs more heavy effects than the budget and always keeps the newest', () => {
    const { vfx, shown } = bench();
    for (let round = 0; round < 3; round++) {
      for (const id of presetIds) {
        vfx.play(id, { radius: 3 });
        expect(vfx.heavy).toBeLessThanOrEqual(HEAVY_BUDGET);
      }
    }
    vfx.play('requiem', { radius: 8 });
    expect(shown('requiem')).toBeGreaterThan(0);
    vfx.clear();
    expect([vfx.active, vfx.heavy]).toEqual([0, 0]);
  });

  it('gives everything back when it is disposed', () => {
    const { vfx, fx } = bench();
    expect(liveResources()).toBeGreaterThan(0);
    open.pop();
    vfx.dispose();
    expect(liveResources()).toBe(0);
    expect(fx.children).toHaveLength(0);
  });
});

describe('the boss', () => {
  it('has a bell as wide as the ground his first toll spares', () => {
    expect(BELL_MOUTH).toBe(BOSS_AI.tollFrom);
  });

  it('tolls, breaks and falls with an effect at each moment', () => {
    const { vfx, shown } = bench();
    const w = arena();
    const moment = (type: number, b = 0): void => {
      w.events.push(type as typeof Ev.BossPhase, 0, b, 0, 0, 0, 1, 1);
      vfx.onEvents(w);
      w.events.clear();
      vfx.update(w, DT);
    };
    moment(Ev.BossPhase);
    expect(shown('bosstoll')).toBe(1);
    vfx.clear();
    moment(Ev.BossStagger);
    expect(vfx.active).toBeGreaterThan(0);
    vfx.clear();
    moment(Ev.EnemyDeath, EnemyType.Boss);
    expect(shown('bosstoll')).toBe(1);
  });
});
