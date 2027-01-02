import { readFileSync, readdirSync } from 'node:fs';
import { Color, GreaterDepth, Group, Mesh, Vector3, type Material } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CUES } from '@/game/audio/cues';
import { Ev } from '@/game/core/events';
import { BellEnd, BellRule, ClassId, ContractEnd, ContractKind, ContractState, DamageType, EnemyType, HazardKind, HazardShape, ProjectileKind, Slot, Tier, WaxBeat, WaxFlag } from '@/game/core/ids';
import { GREAT_ORDER } from '@/game/render/ahead';
import { BELL_LIGHT } from '@/game/render/bell-look';
import { CONTRACT_LIGHT } from '@/game/render/contract-glyph';
import { GroundBaker, setGround } from '@/game/render/ground-field';
import { createTelegraphs, WARNING_COLOURS } from '@/game/render/telegraphs';
import type { Stage } from '@/game/render/types';
import { BossMode, Web } from '@/game/sim/boss';
import { cordCount } from '@/game/sim/bosses/wright';
import { hazardSpec, spawnBurst, spawnHazard } from '@/game/sim/hazards';
import { Source } from '@/game/sim/ledger';
import { projectileSpec, spawnProjectile } from '@/game/sim/projectiles';
import { ANSWER, BELL, BOSS_AI, CONTRACT, ELITE_RING, LEAP, NIGHT, SKILLS, WRIGHT_AI } from '@/game/sim/tuning';
import { CONTRACT_GROUP, createInput, type World } from '@/game/sim/world';
import { createProfile } from '@/game/systems/profile';
import { parseSave } from '@/game/systems/save';
import { SKILL_TREES, allocateSkill } from '@/game/systems/skill-tree';
import { ICON_IDS } from '@/game/ui/icons';
import { contactOf, E, Particles, R, RingStyle, TOLLS } from '@/game/vfx/particles';
import { PRESETS } from '@/game/vfx/presets';
import { BELL_MOUTH } from '@/game/vfx/presets/bosstoll';
import { RING_SIZE } from '@/game/vfx/presets/footring';
import { cloneGeometry, FROST, GOLD, liveResources, type Stop } from '@/game/vfx/shared';
import { createVfx, HEAVY_BUDGET, type VfxSystem } from '@/game/vfx/system';
import { arena, input, press, run } from './sim-arena';
import { nightWorld } from './sim-night';
import { circle, clearAdds, fight, holdLife, slay } from './sim-hall';

const presetIds = new Set(PRESETS.map((p) => p.id));
const DT = 1 / 60;

const range = (id: string): { min: number; max: number } => {
  let found: { min: number; max: number } | null = null;
  (function look(node: unknown): void {
    if (node === null || typeof node !== 'object') return;
    const { id: name, acceptance } = node as { id?: string; acceptance?: { min: number; max: number } };
    if (name === id && acceptance) found = acceptance;
    Object.values(node).forEach(look);
  })(JSON.parse(readFileSync('docs/reference-manifest.json', 'utf8')));
  if (!found) throw new Error(`no target ${id}`);
  return found;
};

/** Only what the effects touch: a parent group and the light pool. */
function bench(decal?: (kind: string, x: number, z: number, yaw: number, size: number, life: number) => void): { vfx: VfxSystem; fx: Group; shown(id: string): number } {
  const fx = new Group();
  const vfx = createVfx({ layers: { fx }, lights: { flash: () => undefined } } as unknown as Stage, { decal });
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
    const enemy = new Set(['slamcrack', 'chainline', 'cindermeteor', 'bosstoll', 'frostbomb', 'volatileorb', 'lightningmark', 'poisonpool', 'gravering', 'waxsplash', 'live-projectiles', 'naildrive', 'cordpull', 'coffinlid']);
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

  it('runs a clock round the hero while he may give the Answer', () => {
    const { vfx, fx } = bench();
    const w = arena();
    const left = (): number => (fx.children.find((o) => o.name === 'footring')!.children[0]!.userData.fx2 as { y: number }).y;
    for (const [seconds, share] of [[0, 0], [ANSWER.seconds, 1], [ANSWER.seconds / 2, 0.5], [-0.01, 0]] as const) {
      w.hero.answerT = seconds;
      vfx.update(w, DT);
      expect(left()).toBeCloseTo(share);
    }
    w.hero.answerT = 1;
    w.hero.dead = 1;
    vfx.update(w, DT);
    expect(left()).toBe(0);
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

describe('marks and rings on the ground', () => {
  it('stay as long as the reference shows them, whoever leaves them', () => {
    const { min, max } = range('decal-life');
    const lives = new Map<string, number>();
    const { vfx } = bench((kind, _x, _z, _yaw, _size, life) => lives.set(kind, life));
    const w = arena();
    for (const id of presetIds) {
      vfx.play(id, { radius: 3, power: 1.2 });
      for (let k = 0; k < 40; k++) vfx.update(w, 0.1);
    }
    expect([...lives.keys()].sort()).toEqual(['ash', 'blood', 'crack', 'frost', 'scorch', 'wax']);
    for (const [kind, life] of lives) {
      expect(life, kind).toBeGreaterThanOrEqual(min);
      expect(life, kind).toBeLessThanOrEqual(max);
    }
  });

  it('puts the area ring of the reference round the hero when his core skill lands', () => {
    const { vfx } = bench();
    const w = arena();
    const ring = vi.spyOn(vfx.particles, 'ring');
    const size = range('impact-ring-size');
    const seconds = range('impact-ring-life');
    const def = SKILLS[ClassId.Penitent]!.find((s) => s.slot === Slot.Core)!;
    const hit = Math.round(def.steps[0]!.windup / DT);
    play(w, vfx, hit - 2, Slot.Core);
    expect(ring).not.toHaveBeenCalled();
    play(w, vfx, 4);
    const [spec, x, , z, radius, life] = ring.mock.calls.find((c) => c[0] === R.goldOpen)!;
    expect(Math.hypot(x - w.hero.x, z - w.hero.z)).toBeLessThan(0.3);
    // Nothing white lies under his feet: the ring starts hollow (ringMaterial: from 0.5 on), and no flash fills it.
    expect(spec.from).toBeGreaterThanOrEqual(0.5);
    expect(ring.mock.calls.filter((c) => c[0].style === RingStyle.Flash)).toEqual([]);
    // `radius` is the crest. In the picture of the blow its light falls to a quarter at 1.1 radii (rules.mjs, impact-ring-size).
    expect(radius * 2 * 1.1).toBeGreaterThanOrEqual(size.min);
    expect(radius * 2 * 1.1).toBeLessThanOrEqual(size.max);
    expect(life).toBeGreaterThan(seconds.min);
    expect(life).toBeLessThan(seconds.max);
  });

  it('opens the blow of the ultimate as a ring too, with nothing white inside', () => {
    const { vfx } = bench();
    const ring = vi.spyOn(vfx.particles, 'ring');
    vfx.play('requiem', { radius: 8.5 });
    const w = arena();
    for (let k = 0; k < 3 / DT; k++) vfx.update(w, DT);
    const filled = [...ring.mock.calls].filter(([spec]) => spec.style === RingStyle.Flash || (spec.style === RingStyle.Impact && spec.from < 0.5));
    expect(ring.mock.calls.filter(([spec]) => spec.style === RingStyle.Impact)).toHaveLength(1);
    expect(filled).toEqual([]);
  });

  it('throws nothing up where there is no ground', () => {
    const field = new GroundBaker(-8, -8, 16, 16);
    field.slab(-8, -8, 0, 8);
    setGround(field.finish());
    const p = new Particles();
    const seen = (x: number, y: number): boolean => {
      p.clear();
      p.emit(E.dust, x, y, 0, 8, 0, 1, 0, 1);
      p.update(1e-3);
      return p.object.children.some((o) => o.visible);
    };
    expect(seen(-4, 0.1)).toBe(true);
    expect(seen(4, 0.1)).toBe(false);
    // What comes from a body in the air is not bound to the ground.
    expect(seen(4, 1.2)).toBe(true);
    p.dispose();
    setGround(null);
  });
});

describe('the bell of the night', () => {
  it('sends a ring with every stroke, and with the second his five skills fly to it, one after the other', () => {
    const { vfx } = bench();
    const w = nightWorld(ClassId.Penitent, 1);
    const ring = vi.spyOn(vfx.particles, 'ring');
    const emit = vi.spyOn(vfx.particles, 'emit');
    const strokes = () => ring.mock.calls.filter((c) => c[0] === TOLLS[BellRule.Dead]!.thin).length;
    const night = w.director.night!;
    night.pack = NIGHT.packs.length;
    // The stroke from afar that nobody can place yet shows nothing.
    night.t = NIGHT.hint - DT;
    play(w, vfx, 10);
    expect(strokes()).toBe(0);
    night.t = NIGHT.bell - DT;
    play(w, vfx, Math.round(NIGHT.apart / DT) - 2);
    expect(strokes()).toBe(1);
    const flames = () => emit.mock.calls.filter((c) => c[0] === E.ownFlame);
    expect(flames()).toEqual([]);
    const { x, z } = w.hero;
    play(w, vfx, Math.round(2 / DT));
    expect(strokes()).toBe(3);
    const far = flames().map((c) => Math.hypot(c[1] - x, c[3] - z));
    expect(Math.min(...far)).toBeLessThan(1);
    const way = Math.hypot(night.from.x - x, night.from.z - z);
    expect(Math.max(...far)).toBeGreaterThan(way * 0.9);
    expect(Math.max(...far)).toBeLessThan(way * 1.1);
    // His fall has motes of its own.
    expect(emit.mock.calls.filter((c) => c[0] === E.holyMote && c[4] === 8)).toHaveLength(5);
  });
});

describe('rings that harm', () => {
  it('go off at the size of an elite, and only the toll of the boss shows his bell', () => {
    const { vfx, shown } = bench();
    const w = arena();
    const ring = vi.spyOn(vfx.particles, 'ring');
    const fire = (kind: number, shape: number): void => {
      spawnHazard(w, Object.assign(hazardSpec(kind, shape, 1, 6, 6, ELITE_RING.radius), { windup: DT * 2, damage: 1 }));
      play(w, vfx, 6);
    };
    fire(HazardKind.RingRed, HazardShape.Circle);
    const crest = ring.mock.calls.find((c) => c[0] === R.danger)![4];
    expect(crest).toBeGreaterThan(ELITE_RING.radius * 0.6);
    expect(crest).toBeLessThan(ELITE_RING.radius);
    expect(shown('bosstoll')).toBe(0);
    fire(HazardKind.BellToll, HazardShape.Ring);
    expect(shown('bosstoll')).toBe(1);
  });
});

describe('the leap of the ultimate', () => {
  it('blasts where he takes off, and strikes, cracks and tolls where he comes down', () => {
    const cracks: number[] = [];
    const { vfx, fx, shown } = bench((kind, x, z) => { if (kind === 'crack') cracks.push(Math.hypot(x, z)); });
    const w = arena();
    w.events.clear();
    const leap = press(Slot.Ultimate);
    leap.aimX = w.hero.x + 5;
    leap.aimZ = w.hero.z;
    const from = w.hero.x;
    const ring = vi.spyOn(vfx.particles, 'ring');
    const step = (i = input()): void => {
      for (const e of run(w, i, 1)) w.events.push(e.type, e.a, e.b, e.x, e.z, e.dx, e.dz, e.v, e.w, e.flags);
      vfx.onEvents(w);
      w.events.clear();
      vfx.update(w, DT);
    };
    step(leap);
    while (w.hero.y === 0) step();
    expect(shown('requiem')).toBe(1);
    const blast = ring.mock.calls.find((c) => c[0] === R.shock)!;
    expect(Math.abs(blast[1] - from)).toBeLessThan(0.2);
    // In the air the sign already lies where he will land.
    const sign = fx.children.find((o) => o.name === 'requiem')!;
    const landing = w.hero.aimX;
    expect(landing - from).toBeGreaterThan(3);
    expect(sign.position.x).toBeCloseTo(landing, 5);
    ring.mockClear();
    while (w.hero.y > 0) step();
    for (let k = 0; k < 3; k++) step();
    // One white ring where his blade comes down. More light than that, and he is lost in it at the moment of his blow.
    const white = ring.mock.calls.filter((c) => c[0].style !== RingStyle.Shock);
    expect(white).toHaveLength(1);
    expect(white[0]![0]).toMatchObject({ style: RingStyle.Impact, mid: R.gold.mid });
    expect(Math.abs(white[0]![1] - landing)).toBeLessThan(0.1);
    expect(white[0]![4]).toBeGreaterThan(2.5);
    expect(white[0]![0].gain).toBeLessThanOrEqual(0.6);
    expect(cracks).toHaveLength(1);
    // He walks away; the later tolls stay.
    const walk = input();
    walk.moveX = -1;
    for (let k = 0; k < 60; k++) step(walk);
    expect(Math.abs(w.hero.x - landing)).toBeGreaterThan(1);
    for (const c of ring.mock.calls) if (c[0] === R.shock) expect(c[1]).toBeCloseTo(landing, 1);
  });

  it('widens and weakens the foot ring under him, which stays on the ground', () => {
    const { vfx, fx } = bench();
    const w = arena();
    const foot = fx.children.find((o) => o.name === 'footring')!;
    const strength = (): number => (foot.userData.fx as { z: number }).z;
    for (let k = 0; k < 60; k++) vfx.update(w, DT);
    const [size, rest] = [foot.scale.x, strength()];
    w.hero.y = LEAP.height;
    vfx.update(w, DT);
    expect(foot.position.y).toBe(0);
    expect(foot.scale.x).toBeGreaterThan(size * 1.2);
    expect(strength()).toBeLessThan(rest * 0.8);
  });
});

describe('colours of the warnings', () => {
  /** Severe colour blindness in linear rgb (Machado, Oliveira and Fernandes 2009). */
  const EYES = {
    protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
    deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  };
  /** CIE Lab of a colour as such an eye sees it. */
  const lab = (c: Color, m: number[]): Vector3 => {
    const v = [0, 3, 6].map((k) => Math.min(1, Math.max(0, m[k]! * c.r + m[k + 1]! * c.g + m[k + 2]! * c.b)));
    const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const x = f((0.4124 * v[0]! + 0.3576 * v[1]! + 0.1805 * v[2]!) / 0.9505);
    const y = f(0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!);
    const z = f((0.0193 * v[0]! + 0.1192 * v[1]! + 0.9505 * v[2]!) / 1.089);
    return new Vector3(116 * y - 16, 500 * (x - y), 200 * (y - z));
  };
  /** Colour of the line where it burns: about the third stop. */
  const line = (stops: readonly Stop[]): Color => new Color(stops[2]![1]);
  /** The field of a warning as it is painted over a floor. */
  const field = (floor: number, fill: number, cover: number): Color => new Color(floor).lerp(new Color(fill), cover);
  const FLOORS: [string, number, number][] = [['snow', 0x9fa9ab, 0.39], ['crypt', 0x33332c, 0.2], ['arena', 0x4a5048, 0.2]];
  const worst = (look: (c: (x: Color) => Vector3) => number): number => Math.min(...Object.values(EYES).map((m) => look((x) => lab(x, m))));

  it('of the clear set stand out from every floor and from each other without telling red from green', () => {
    const set = WARNING_COLOURS.clear;
    for (const [name, floor, cover] of FLOORS) {
      for (const [what, stops, fill] of [['danger', set.danger, set.fill], ['bomb', set.amber, set.amberFill]] as const) {
        expect(worst((see) => see(field(floor, fill, cover)).distanceTo(see(new Color(floor)))), `${what} field on ${name}`).toBeGreaterThan(10);
        expect(worst((see) => see(line(stops)).distanceTo(see(field(floor, fill, cover)))), `${what} line on ${name}`).toBeGreaterThan(40);
      }
    }
    // The red set does not reach that: this is what the setting is for.
    const ember = WARNING_COLOURS.ember;
    expect(worst((see) => see(field(0x4a5048, ember.fill, 0.2)).distanceTo(see(new Color(0x4a5048))))).toBeLessThan(10);
  });

  it('of the clear set never look like a skill of a hero', () => {
    const { danger, amber, fill } = WARNING_COLOURS.clear;
    // Gold and frost are pale: a warning is told by its deep blue, in the field of one and in the line of the other.
    for (const own of [GOLD, FROST]) {
      expect(worst((see) => see(new Color(fill)).distanceTo(see(line(own))))).toBeGreaterThan(60);
      expect(worst((see) => see(line(amber)).distanceTo(see(line(own))))).toBeGreaterThan(30);
      expect(worst((see) => see(line(danger)).distanceTo(see(line(own))))).toBeGreaterThan(30);
    }
  });

  it('of both sets, the four lights of the bells and the wax of the contracts are never taken for each other, however somebody sees colours', () => {
    const eyes = { ...EYES, full: [1, 0, 0, 0, 1, 0, 0, 0, 1], tritan: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039] };
    const warnings = [0xcc5c58, 0xb8680f, 0x2450dc, 0xffd83c];
    expect(BELL_LIGHT).toHaveLength(Object.keys(BellRule).length);
    for (const [eye, m] of Object.entries(eyes)) {
      const seen = (hex: number): Vector3 => lab(new Color(hex), m);
      BELL_LIGHT.forEach((light, rule) => {
        for (const other of BELL_LIGHT.slice(rule + 1)) expect(seen(light).distanceTo(seen(other)), `${eye}: bell ${rule} and ${other.toString(16)}`).toBeGreaterThan(24);
        for (const warning of warnings) expect(seen(light).distanceTo(seen(warning)), `${eye}: bell ${rule} and warning ${warning.toString(16)}`).toBeGreaterThan(16);
        expect(seen(light).distanceTo(seen(CONTRACT_LIGHT)), `${eye}: bell ${rule} and contract`).toBeGreaterThan(24);
      });
      for (const warning of warnings) expect(seen(CONTRACT_LIGHT).distanceTo(seen(warning)), `${eye}: contract and warning ${warning.toString(16)}`).toBeGreaterThan(16);
    }
  });

  it('share the positions of their stops, or a change of the setting would need new shaders', () => {
    const at = (stops: readonly Stop[]): number[] => stops.map((s) => s[0]);
    expect(at(WARNING_COLOURS.clear.danger)).toEqual(at(WARNING_COLOURS.ember.danger));
    expect(at(WARNING_COLOURS.clear.amber)).toEqual(at(WARNING_COLOURS.ember.amber));
  });
});

describe('standing bells', () => {
  const bells = Object.values(BellRule).map((rule) => ({ x: 0, z: 0, rotY: 0, rule, places: [] }));
  const ringing = (): World => {
    const w = arena();
    w.level.bells = bells;
    return w;
  };
  type Kind = 'wave' | 'thin' | 'call';
  /** Shows one event and returns the rings of bells it drew, as rule and kind. */
  const tell = (type: number, b: number, v: number, flags = 0, a = 0, last: number = DamageType.Holy, aside = 3): { rings: [number, Kind][]; gain: number; vfx: VfxSystem } => {
    const drawn = vi.spyOn(Particles.prototype, 'ring');
    const { vfx } = bench();
    const w = ringing();
    w.events.push(type as typeof Ev.BellRung, a, b, w.hero.x + aside, w.hero.z, 0, 0, v, last, flags);
    vfx.onEvents(w);
    vfx.update(w, DT);
    // The rings that follow one another.
    for (let t = 0; t < (type === Ev.HazardFire ? 0.3 : 0); t += DT) {
      w.events.clear();
      w.time += DT;
      vfx.update(w, DT);
    }
    const rings = drawn.mock.calls.flatMap(([spec]) => TOLLS.flatMap((t, rule) => (['wave', 'thin', 'call'] as const).filter((k) => t[k] === spec).map((k): [number, Kind] => [rule, k])));
    const gain = Math.max(0, ...drawn.mock.calls.map((call) => call[7]));
    drawn.mockRestore();
    return { rings, gain, vfx };
  };

  it('toll in their own light, and other blasts of the hero stay what they are', () => {
    for (const rule of Object.values(BellRule)) {
      // The rings of the vows cross. One of the dead is weak, and so are two blows that fell close together: no wave.
      const weak = rule === BellRule.Dead || rule === BellRule.Far;
      const thin = Array.from({ length: rule === BellRule.Vow ? 2 : 1 }, (): [number, Kind] => [rule, 'thin']);
      expect(tell(Ev.HazardFire, HazardKind.HeroPillar, 3, Source.Bell + rule, 0, 1).rings).toEqual(weak ? thin : [[rule, 'wave'], ...thin]);
    }
    expect(tell(Ev.HazardFire, HazardKind.HeroPillar, 3, Source.Burn).rings).toEqual([]);
    // What the sim says about a real one.
    const drawn = vi.spyOn(Particles.prototype, 'ring');
    const w = ringing();
    spawnBurst(w, 0, 0, 3, 10, DamageType.Holy, 0, 0, Source.Bell + BellRule.Vow);
    play(w, bench().vfx, 30);
    expect(drawn.mock.calls.map(([spec]) => spec)).toContain(TOLLS[BellRule.Vow]!.wave);
    drawn.mockRestore();
  });

  it('toll brighter with each of the dead and every metre between two blows, and the other two always alike', () => {
    const bright = (rule: number, last: number, aside: number): number => tell(Ev.HazardFire, HazardKind.HeroPillar, 3, Source.Bell + rule, 0, last, aside).gain;
    const dead = Array.from({ length: BELL.dead.most }, (_, k) => bright(BellRule.Dead, k + 1, 3));
    expect(dead).toEqual([...dead].sort((a, b) => a - b));
    expect(dead.at(-1)! / dead[0]!).toBeGreaterThan(3);
    // All of them together have more rings as well.
    expect(tell(Ev.HazardFire, HazardKind.HeroPillar, 3, Source.Bell, 0, BELL.dead.most).rings.length).toBeGreaterThan(4);
    const water = [BELL.far.least, 0.6, 0.8, 1].map((worth) => bright(BellRule.Far, worth * 100, 3));
    expect(water).toEqual([...water].sort((a, b) => a - b));
    expect(water.at(-1)! / water[0]!).toBeGreaterThan(2);
    for (const rule of [BellRule.Vow, BellRule.Step]) expect(bright(rule, DamageType.Holy, 0)).toBe(1);
  });

  it('close a ring on him once he has gathered all of the dead, and not before', () => {
    const drawn = vi.spyOn(Particles.prototype, 'ring');
    const { vfx } = bench();
    const w = ringing();
    const calls = (dead: number): number => {
      drawn.mockClear();
      w.bells.gathered = dead;
      for (let k = 0; k < 5; k++) vfx.update(w, DT);
      return drawn.mock.calls.filter(([spec]) => spec === TOLLS[BellRule.Dead]!.call).length;
    };
    const { most } = BELL.dead;
    // Once for each time they are complete, however long he holds them back.
    expect([0, most - 1, most, most, 0, 1, most].map(calls)).toEqual([0, 0, 1, 0, 0, 0, 1]);
    drawn.mockRestore();
  });

  it('mark the place of every body until it climbs, and end with a ring unless he fell', () => {
    expect(tell(Ev.BellRung, BellRule.Far, 1.1).rings).toEqual([[BellRule.Far, 'thin']]);
    const { rings, vfx } = tell(Ev.BellRise, EnemyType.Husk, 1.1, 0, BellRule.Step);
    expect(rings).toEqual([[BellRule.Step, 'call']]);
    const w = ringing();
    for (let t = 0; t < 1.05; t += DT) vfx.update(w, DT);
    expect(vfx.active).toBe(1);
    for (let t = 0; t < 0.3; t += DT) vfx.update(w, DT);
    expect(vfx.active).toBe(0);
    expect(tell(Ev.BellOver, BellRule.Vow, BellEnd.RanOut).rings).toEqual([[BellRule.Vow, 'thin']]);
    expect(tell(Ev.BellOver, BellRule.Vow, BellEnd.HeroFell).rings).toEqual([]);
  });

  it('leave the places of the heavy effects alone, however often they toll', () => {
    const { vfx } = bench();
    const w = ringing();
    for (let k = 0; k < 60; k++) {
      w.events.push(Ev.HazardFire, 0, HazardKind.HeroPillar, k % 7, 0, 0, 0, 3, DamageType.Holy, Source.Bell + (k % 4));
      vfx.onEvents(w);
      w.events.clear();
      vfx.update(w, DT);
      expect(vfx.heavy).toBe(0);
    }
  });
});

describe('wax', () => {
  it('throws up what it was made into: sparks and soot, pieces, drops, frost, and nothing when it turns by itself', () => {
    const thrown = (a: number, lump: number, flags: number): unknown[] => {
      const { vfx } = bench();
      const emit = vi.spyOn(vfx.particles, 'emit');
      const w = arena({ wax: [[-9, -9, 9, 9]] });
      w.events.push(Ev.Wax, a, lump, 3, 0, 0, 0, 2, 0, flags);
      vfx.onEvents(w);
      return [...new Set(emit.mock.calls.map(([spec]) => spec))];
    };
    const { ByHero, Poured } = WaxFlag;
    expect(thrown(WaxBeat.Out, 1, ByHero)).toEqual([E.ember, E.soot]);
    expect(thrown(WaxBeat.Out, 1, 0)).toEqual([E.ember, E.soot]);
    expect(thrown(WaxBeat.Off, 1, ByHero)).toContain(E.bone);
    expect(thrown(WaxBeat.Soft, 0, Poured)).toEqual([E.wax]);
    expect(thrown(WaxBeat.Soft, 0, ByHero)).toContain(E.smoke);
    expect(thrown(WaxBeat.Set, 0, ByHero)).toContain(E.frostMote);
    expect(thrown(WaxBeat.Merge, 1, 0)).toEqual([E.wax]);
    for (const beat of [WaxBeat.Soft, WaxBeat.Set]) expect(thrown(beat, 1, 0)).toEqual([]);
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

describe('missiles in flight', () => {
  const KINDS = [ProjectileKind.FrostShard, ProjectileKind.BoneSpear, ProjectileKind.FrostOrb, ProjectileKind.WaxOrb];
  const shown = (kinds: readonly number[]): { at(layer: string): number[] } => {
    const w = arena();
    const { vfx, fx } = bench();
    // The star flies with the radius that the skill has in the rules: its look once asked for a larger one and was never seen.
    const { radius } = SKILLS[ClassId.Rimebinder]![Slot.Core]!;
    kinds.forEach((kind, i) => spawnProjectile(w, projectileSpec(kind, 0, i * 3, 0, 0, 1, 7, kind === ProjectileKind.FrostOrb ? radius : 0.35, 1)));
    vfx.update(w, DT);
    return {
      at(layer) {
        const mesh = fx.getObjectByName(layer) as Mesh & { count: number };
        const own = mesh.geometry.getAttribute('aBody').array;
        const body = { 'shot bodies': 0, 'shot splinters': 1, 'shot stars': 2 }[layer];
        return mesh.visible ? [...Array(mesh.count).keys()].filter((k) => own[k * 4]! > 0 && own[k * 4 + 2] === body) : [];
      },
    };
  };

  it('gives the bolt, the spear and the star a body each, and the orb of wax none', () => {
    const all = shown(KINDS);
    expect(all.at('shot splinters')).toEqual([0]);
    expect(all.at('shot bodies')).toEqual([1]);
    expect(all.at('shot stars')).toEqual([2]);
    const wax = shown([ProjectileKind.WaxOrb]);
    for (const layer of ['shot splinters', 'shot bodies', 'shot stars']) expect(wax.at(layer)).toEqual([]);
  });

  it.each(['splinter', 'star'] as const)('has a %s that is closed and shows its outside', (kind) => {
    const g = cloneGeometry(kind);
    const p = g.getAttribute('position').array;
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    let volume = 0;
    const sides = new Map<string, number>();
    const name = (v: Vector3): string => v.toArray().map((x) => (Math.round(x * 1e4) / 1e4 || 0).toFixed(4)).join();
    for (let i = 0; i < p.length; i += 9) {
      a.fromArray(p, i); b.fromArray(p, i + 3); c.fromArray(p, i + 6);
      for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
        sides.set(`${name(from)}>${name(to)}`, (sides.get(`${name(from)}>${name(to)}`) ?? 0) + 1);
        sides.set(`${name(to)}>${name(from)}`, (sides.get(`${name(to)}>${name(from)}`) ?? 0) - 1);
      }
      volume += a.dot(b.cross(c)) / 6;
    }
    expect([...sides.values()].filter((n) => n !== 0), 'every edge has a face on both sides').toEqual([]);
    expect(volume).toBeGreaterThan(0);
    g.dispose();
  });
});

/** The drawing of the marks, the web and the contracts, with what it hands to the graphics card. */
const marks = (): { update(w: World): void; rows(name: string): { count: number; at(attribute: string, row: number): number[] } } => {
  const fx = new Group();
  const t = createTelegraphs({ layers: { fx } } as unknown as Stage);
  open.push(t as unknown as VfxSystem);
  return {
    update: (w) => t.update(w, DT),
    rows: (name) => {
      const mesh = fx.getObjectByName(name) as Mesh & { count: number };
      return { count: mesh.visible ? mesh.count : 0, at: (attribute, row) => [0, 1, 2, 3].map((k) => mesh.geometry.getAttribute(attribute).array[row * 4 + k]!) };
    },
  };
};

describe('a warning behind a great enemy', () => {
  const warned = (w: World): void => { spawnHazard(w, hazardSpec(HazardKind.ConeRed, HazardShape.Cone, 1, 3, 2, 6)); };
  const BEHIND = `warning ${HazardShape.Cone} behind somebody`;

  it('is drawn a second time while one is there, and for nobody else', () => {
    const w = arena();
    const m = marks();
    warned(w);
    m.update(w);
    expect(m.rows(`warning ${HazardShape.Cone}`).count).toBe(1);
    expect(m.rows(BEHIND).count).toBe(0);
    w.boss = 0;
    m.update(w);
    expect(m.rows(BEHIND).count).toBe(1);
    expect(m.rows(BEHIND).at('aSpot', 0)).toEqual(m.rows(`warning ${HazardShape.Cone}`).at('aSpot', 0));
    w.hazards.active.fill(0);
    w.hazards.used = 0;
    m.update(w);
    expect(m.rows(BEHIND).count).toBe(0);
  });

  it('comes right after him and before the ground, and only where something is nearer', () => {
    const fx = new Group();
    const t = createTelegraphs({ layers: { fx } } as unknown as Stage);
    open.push(t as unknown as VfxSystem);
    const all: Mesh[] = [];
    fx.traverse((o) => { if (o.name.endsWith('behind somebody')) all.push(o as Mesh); });
    expect(all).toHaveLength(4);
    for (const mesh of all) {
      expect(mesh.renderOrder).toBeGreaterThan(GREAT_ORDER);
      expect(mesh.renderOrder).toBeLessThan(0);
      const { transparent, depthFunc, depthWrite, depthTest } = mesh.material as Material;
      // Among the solid things: after the transparent ones everybody would be in the depth buffer.
      expect({ transparent, depthFunc, depthWrite, depthTest }).toEqual({ transparent: false, depthFunc: GreaterDepth, depthWrite: false, depthTest: true });
    }
  });
});

describe('contracts', () => {
  const asked = (kind: number): World => arena({ contract: { kind, x: 3, z: 2, rotY: 0.5, seed: 0.4, gifts: [0, 0, 0], every: 1, bell: -1 } });
  const shown = (w: World, m: ReturnType<typeof marks>, seconds: number): void => { for (let t = 0; t < seconds; t += DT) m.update(w); };

  it('have a nail in the floor for each that holds the lid, and none of them when it is open or far away', () => {
    const w = asked(ContractKind.Lid);
    const m = marks();
    const nails = (): number => m.rows('nail walls').count;
    for (let gone = 0; gone <= CONTRACT.lid.nails; gone++) {
      w.contract.count = gone;
      m.update(w);
      if (gone) expect(nails(), 'the one that has just come loose sinks').toBe(CONTRACT.lid.nails - gone + 1);
      shown(w, m, 0.5);
      expect(nails()).toBe(CONTRACT.lid.nails - gone);
    }
    w.contract.count = 0;
    m.update(w);
    expect(nails()).toBe(CONTRACT.lid.nails);
    // In front of the long side, where the hero comes from.
    for (let k = 0; k < CONTRACT.lid.nails; k++) {
      const [x, z] = m.rows('nail walls').at('aFoot', k);
      expect((x! - 3) * Math.sin(0.5) + (z! - 2) * Math.cos(0.5)).toBeCloseTo(0.86, 2);
    }
    w.hero.x = 60;
    m.update(w);
    expect(nails()).toBe(0);
    w.hero.x = 0;
    w.contract.state = ContractState.Running;
    shown(w, m, 0.5);
    expect(nails()).toBe(0);
    // Already open when somebody comes into the picture: nothing sinks.
    const late = marks();
    late.update(w);
    expect(late.rows('nail walls').count).toBe(0);
  });

  it('tighten the two ends of the rope at whoever lies until the clock has run out, and draw nothing red', () => {
    const w = asked(ContractKind.Rope);
    const m = marks();
    const c = w.contract;
    c.bodies = 3;
    [0, 4, 2].forEach((x, k) => { c.x[k] = x; c.z[k] = k; });
    shown(w, m, 1);
    const cords = (): number[] => Array.from({ length: m.rows('burning ground').count }, (_, k) => +m.rows('burning ground').at('aState', k)[0]!.toFixed(3));
    expect(cords()).toEqual([1, 1, 1]);
    const [x, z] = m.rows('burning ground').at('aSpot', 1);
    expect([x, z]).toEqual([4, 1]);
    c.down[1] = 1;
    Object.assign(c, { clockMax: 8, clock: 2 });
    m.update(w);
    expect(cords(), 'between the first and the second, the second and the third').toEqual([0.25, 0.25, 1]);
    for (const shape of Object.values(HazardShape)) expect(m.rows(`warning ${shape}`).count).toBe(0);
    c.bodies = 0;
    shown(w, m, 1);
    expect(cords()).toEqual([]);
  });

  it('throw the lid open, close it over a hero who fell, and wind the rope only round whom it pulls', () => {
    const tell = (kind: number, type: number, b: number, v: number, group = CONTRACT_GROUP): string[] => {
      const { vfx, shown } = bench();
      const w = asked(kind);
      w.enemies.group[0] = group;
      w.enemies.radius[0] = 0.5;
      w.events.push(type as typeof Ev.Contract, type === Ev.Contract ? kind : 0, b, 3, 2, 0, 1, v, Tier.Elite);
      vfx.onEvents(w);
      return ['coffinlid', 'cordpull'].filter((id) => shown(id) > 0);
    };
    const { Lid, Rope } = ContractKind;
    const { Running, Kept, Lost } = ContractState;
    expect(tell(Lid, Ev.Contract, Running, 0)).toEqual(['coffinlid']);
    expect(tell(Lid, Ev.Contract, Lost, ContractEnd.HeroFell)).toEqual(['coffinlid']);
    expect(tell(Lid, Ev.Contract, Lost, ContractEnd.GreatEnemy)).toEqual([]);
    expect(tell(Lid, Ev.Contract, Kept, 0)).toEqual([]);
    expect(tell(Rope, Ev.Contract, Running, 0)).toEqual([]);
    expect(tell(Rope, Ev.EnemySpawn, EnemyType.Oathbound, 1)).toEqual(['cordpull']);
    expect(tell(Rope, Ev.EnemySpawn, EnemyType.Oathbound, 0), 'he only stands there asleep').toEqual([]);
    expect(tell(Rope, Ev.EnemySpawn, EnemyType.Oathbound, 1, 0), 'one of the hall').toEqual([]);
    expect(tell(Lid, Ev.EnemySpawn, EnemyType.Oathbound, 1), 'no rope').toEqual([]);
  });
});

describe('the Coffinwright', () => {
  /** Steps the real fight with a hero who runs round him, or who stands still, and hands every step to `see` until it says true. */
  const watch = (w: World, move: boolean, see: () => boolean): void => {
    const inp = createInput();
    let k = 0;
    for (; k < 60 * 30; k++) {
      if (move) circle(w, inp, 6);
      const log = run(w, inp, 1);
      for (const e of log) w.events.push(e.type, e.a, e.b, e.x, e.z, e.dx, e.dz, e.v, e.w, e.flags);
      const done = see();
      w.events.clear();
      if (done) break;
    }
    expect(k, 'the scene of this test').toBeLessThan(60 * 30);
  };
  const LINE = `warning ${HazardShape.Rect}`;

  it('shows every nail, every cord, and which of them will be pulled, before it can hurt', () => {
    const w = fight(0, 1, EnemyType.Wright);
    const f = w.director.boss;
    const m = marks();
    let slack = 0;
    let red = 0;
    watch(w, true, () => {
      m.update(w);
      if (f.web === Web.None) return red > 0;
      const standing = [0, 1, 2, 3, 4].filter((n) => n < f.nails && f.nailT[n]! >= 0);
      const nails = m.rows('nail walls');
      for (const n of standing) {
        const [x, z] = nails.at('aFoot', n);
        expect([x, z]).toEqual([f.nailX[n], f.nailZ[n]]);
      }
      const cords = m.rows('burning ground');
      expect(cords.count, 'no cord ends at a nail in the air').toBe(standing.length < f.nails ? standing.length - 1 : cordCount(f));
      if (f.web === Web.Slack) {
        slack++;
        expect(m.rows(LINE).count, 'nothing is red while he reels').toBe(0);
      } else if (++red > 10) {
        // The bow has gone out of the cords that are pulled, and only those lie in a band.
        expect(nails.count).toBe(f.nails);
        for (let n = 0; n < cords.count; n++) expect(cords.at('aState', n).slice(0, 2), `cord ${n}`).toEqual([f.taut & (1 << n) ? 0 : 1, 1]);
        expect(m.rows(LINE).count).toBe([0, 1, 2, 3, 4].filter((n) => f.taut & (1 << n)).length);
      }
      return false;
    });
    expect(slack * DT).toBeGreaterThan(0.8);
    expect(red * DT).toBeGreaterThan(1.1);
  });

  it('shows a nail in the air that will only drive another one deeper, and never a second one in the floor', () => {
    const w = fight(0, 1, EnemyType.Wright);
    const f = w.director.boss;
    const m = marks();
    let most = 0;
    watch(w, false, () => {
      m.update(w);
      most = Math.max(most, m.rows('nail walls').count);
      return f.nails === 1 && f.nailT[0]! > 2.4;
    });
    expect(most).toBe(2);
    expect(m.rows('nail walls').count).toBe(1);
  });

  it('cracks the floor under a nail that stands, not under blows on its head, and snaps one cord for each band', () => {
    const scene = (move: boolean, until: (w: World) => boolean): { cracks: number; cords: number; bands: number } => {
      let cracks = 0;
      let cords = 0;
      let bands = 0;
      const { vfx, shown } = bench((kind) => void (cracks += kind === 'crack' ? 1 : 0));
      const w = fight(0, 1, EnemyType.Wright);
      const f = w.director.boss;
      let taut = 0;
      watch(w, move, () => {
        vfx.onEvents(w);
        vfx.update(w, DT);
        if (f.web === Web.Red) taut = f.taut;
        else if (taut && !bands) {
          bands = [0, 1, 2, 3, 4].filter((n) => taut & (1 << n)).length;
          cords = shown('cordpull');
        }
        return until(w);
      });
      return { cracks, cords, bands };
    };
    let pulled = false;
    const web = scene(true, (w) => (pulled ||= w.director.boss.web === Web.Red) && w.director.boss.web === Web.None);
    expect(web.cracks).toBe(3);
    expect(web.bands).toBeGreaterThan(1);
    // Around himself lies one more when he has caught himself.
    expect(web.cords === web.bands || web.cords === web.bands + 1).toBe(true);
    expect(scene(false, (w) => w.director.boss.nails === 1 && w.director.boss.nailT[0]! > 2.4).cracks).toBe(1);
  });

  it('winds the cord round him from the first red band until he is free, and then not longer', () => {
    const w = fight(1, 2, EnemyType.Wright);
    const { vfx, shown } = bench();
    const f = w.director.boss;
    let warned = 0;
    let held = -1;
    watch(w, true, () => {
      clearAdds(w);
      holdLife(w, 1);
      vfx.onEvents(w);
      vfx.update(w, DT);
      if (f.bound) {
        // The bands snap in the last step of it.
        if (++warned < 60) expect(shown('cordpull')).toBe(1);
      }
      if (warned && !f.bound) held++;
      // The bands themselves are gone after their three quarters of a second.
      if (held === 60) expect(shown('cordpull')).toBe(1);
      return held > (WRIGHT_AI.bind.seconds + 0.1) * 60;
    });
    expect(warned * DT).toBeCloseTo(WRIGHT_AI.cord.red, 1);
    expect(shown('cordpull')).toBe(0);
  });

  it('opens his lid at a change of phase, never the bell of Osmund, and closes it over him as the picture does', () => {
    const w = fight(0, 1, EnemyType.Wright);
    const { vfx, shown } = bench();
    const see = (): void => {
      vfx.onEvents(w);
      vfx.update(w, DT);
      expect(shown('bosstoll')).toBe(0);
    };
    holdLife(w, 1);
    let opened = -1;
    watch(w, true, () => {
      see();
      if (opened < 0 && shown('coffinlid') > 0) opened = w.enemies.animT[w.boss]!;
      return opened >= 0 && w.director.boss.mode === BossMode.Fight;
    });
    const i = w.boss;
    expect(w.enemies.phase[i]).toBe(1);
    // In the clip the lid holds for 0.4 of the roar.
    expect(opened).toBeCloseTo(0.4, 1);
    slay(w, i);
    watch(w, false, () => {
      see();
      const closed = shown('coffinlid') > 0;
      expect(closed && w.enemies.deathT[i]! < WRIGHT_AI.deathShakes[1]).toBe(false);
      return closed;
    });
    expect(w.enemies.deathT[i]).toBeCloseTo(WRIGHT_AI.deathShakes[1], 1);
  });

  it('rises out of the water only where there is water', () => {
    const splashes = (mode: string): number => {
      const { vfx } = bench();
      const thrown = vi.spyOn(vfx.particles, 'emit');
      const w = arena();
      Object.assign(w.director, { mode });
      w.events.push(Ev.EnemySpawn, 0, EnemyType.Wright, 0, 0, 0, 1, 1, Tier.Boss);
      vfx.onEvents(w);
      for (let k = 0; k < 60; k++) vfx.update(w, DT);
      expect(thrown).toHaveBeenCalled();
      return thrown.mock.calls.filter((c) => c[0] === E.mist).length;
    };
    expect(splashes('bossrush')).toBeGreaterThan(0);
    expect(splashes('dungeon')).toBe(0);
  });
});
