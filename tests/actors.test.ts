import { CustomBlending, GreaterDepth, InterleavedBufferAttribute, Group, Mesh, Vector3, type InstancedBufferGeometry, type Material, type Object3D, type Quaternion, type SkinnedMesh } from 'three/webgpu';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateAnimEvents, validateCharacter } from '@/contracts/asset-manifest.schema';
import { CAP, FIXED_DT } from '@/game/core/constants';
import { Ev, EventQueue } from '@/game/core/events';
import { Anim, ANIM_COUNT, ANIM_NAMES, ENEMY_ASSET, EnemyType, HeroState, Life, LootKind, Rarity, Status, Tier } from '@/game/core/ids';
import { createActors, type ActorsView } from '@/game/render/actors';
import { buildStandIn, HERO_ASSET, loadCharacter, loadWeapon, resolveClips, standInEvents, WEAPON_BASES, type ActorAssets, type ClipInfo } from '@/game/render/character-loader';
import { bakeClips, CORPSES, dissolveAt, flashCurve, keepPose, stridePhase, warpStrike, type KeptPose } from '@/game/render/crowd';
import { GEAR_LOOKS } from '@/game/render/gear';
import { BEAM_START, beamWidth, dropHeight, SETTLE } from '@/game/render/loot-view';
import { U } from '@/game/render/uniforms';
import { TRAIL_LIFE, WeaponTrail } from '@/game/render/weapon-trail';
import { createCandles } from '@/game/sim/candles';
import { createWisps } from '@/game/sim/wisps';
import { createFallen } from '@/game/sim/fallen';
import { COMBAT, ENEMIES, LOOT, SKILLS, WRIGHT_AI } from '@/game/sim/tuning';
import { createEnemyPool, createHeroSim, createLootPool, type World } from '@/game/sim/world';
import { BASES } from '@/game/systems/item-gen';

const ids = [...ENEMY_ASSET, ...HERO_ASSET];

describe('stand-in characters', () => {
  it.each(ids)('%s passes the same contract as a real file', (id) => {
    const events = standInEvents(id);
    expect(validateAnimEvents(events)).toEqual([]);
    const c = buildStandIn(id);
    const names: string[] = [];
    c.root.traverse((o) => names.push(o.name));
    expect(validateCharacter(names, Object.keys(events.clips), events)).toEqual([]);
    expect(c.clips).toHaveLength(ANIM_COUNT);
    // A zero normal would be NaN on the GPU.
    for (const { geometry } of c.meshes) {
      const n = geometry.getAttribute('normal');
      let shortest = 1;
      for (const v of geometry.index!.array) shortest = Math.min(shortest, Math.hypot(n.getX(v), n.getY(v), n.getZ(v)));
      expect(shortest).toBeGreaterThan(0.99);
    }
  });

  it('strikes when the sim does', () => {
    for (const [t, id] of ENEMY_ASSET.entries()) {
      const c = buildStandIn(id);
      for (const a of ENEMIES[t]!.attacks) expect(c.clips[a.anim]!.hitStart).toBeCloseTo(a.windup / (a.windup + a.active + a.recover), 5);
    }
  });

  it('keeps the feet near the ground while standing and lies flat when dead', () => {
    const c = buildStandIn('husk');
    const baked = bakeClips(c, c.meshes[0]!);
    const bones = c.meshes[0]!.skeleton.bones;
    const head = bones.findIndex((b) => b.name === 'head');
    const rest = bones[head]!.getWorldPosition(new Vector3());
    const data = baked.texture.image.data as Float32Array;
    const headY = (row: number): number => {
      const o = (row * bones.length + head) * 12 + 4;
      return data[o]! * rest.x + data[o + 1]! * rest.y + data[o + 2]! * rest.z + data[o + 3]!;
    };
    expect(headY(baked.first[Anim.Idle]!)).toBeGreaterThan(1);
    expect(headY(baked.first[Anim.Death]! + baked.frames[Anim.Death]!)).toBeLessThan(0.5);
  });
});

describe('files', () => {
  /** What GLTFExporter needs of a browser. */
  class Reader {
    result: ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;
    readAsArrayBuffer(b: Blob): void {
      void b.arrayBuffer().then((r) => {
        this.result = r;
        this.onloadend?.();
      });
    }
  }
  const serve = (files: Record<string, BodyInit>): void => {
    vi.stubGlobal('FileReader', Reader);
    // Like a dev server: index.html for everything that is missing.
    vi.stubGlobal('fetch', async (url: string) => new Response(files[url] ?? '<!doctype html><title>page</title>'));
  };
  const toGlb = async (id: string): Promise<ArrayBuffer> => {
    const c = buildStandIn(id);
    // Images need a canvas, which node has not.
    for (const m of c.meshes) Object.assign(m.material, { map: null, roughnessMap: null, metalnessMap: null, emissiveMap: null });
    const animations = c.clips.map((k, a) => Object.assign(k.clip.clone(), { name: ANIM_NAMES[a]! }));
    return await new GLTFExporter().parseAsync(c.root, { binary: true, animations }) as ArrayBuffer;
  };
  afterEach(() => void vi.unstubAllGlobals());

  it('loads a real character and bakes the same poses', async () => {
    vi.stubGlobal('FileReader', Reader);
    const glb = await toGlb('oathbound');
    serve({ '/c/oathbound/oathbound.glb': glb, '/c/oathbound/anim-events.json': JSON.stringify(standInEvents('oathbound')) });
    const c = await loadCharacter('oathbound', '/c');
    const own = buildStandIn('oathbound');
    expect(c.standIn).toBe(false);
    expect(c.height).toBe(own.height);
    expect(c.clips.map((k) => k.hitStart)).toEqual(own.clips.map((k) => k.hitStart));
    const [a, b] = [bakeClips(c, c.meshes[0]!), bakeClips(own, own.meshes[0]!)];
    const [x, y] = [a.texture.image.data as Float32Array, b.texture.image.data as Float32Array];
    const floats = c.meshes[0]!.skeleton.bones.length * 12;
    let worst = 0;
    for (let clip = 0; clip < ANIM_COUNT; clip++) {
      // glTF keeps times as float32, which can round a clip one frame shorter: first and last poses are the same anyway.
      expect(Math.abs(a.frames[clip]! - b.frames[clip]!)).toBeLessThanOrEqual(1);
      for (const [ra, rb] of [[a.first[clip]!, b.first[clip]!], [a.first[clip]! + a.frames[clip]!, b.first[clip]! + b.frames[clip]!]] as const) {
        for (let k = 0; k < floats; k++) worst = Math.max(worst, Math.abs(x[ra * floats + k]! - y[rb * floats + k]!));
      }
    }
    expect(worst).toBeLessThan(0.001);
  });

  it('uses the stand-in for missing and for broken files', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    serve({});
    expect((await loadCharacter('husk', '/c')).standIn).toBe(true);
    expect((await loadWeapon('flail_censer', '/c')).bladeTo).toBeGreaterThan(0.3);
    expect(warn).not.toHaveBeenCalled();
    const glb = await toGlb('husk');
    serve({ '/c/husk/husk.glb': glb, '/c/husk/anim-events.json': '{"version":1,"clips":{}}' });
    expect((await loadCharacter('husk', '/c')).standIn).toBe(true);
    expect(warn.mock.calls.filter(([text]) => String(text).startsWith('character husk'))).toHaveLength(1);
    warn.mockRestore();
  });
});

describe('clips', () => {
  const clip = (loop: boolean): ClipInfo => ({ clip: null as never, duration: 1, loop, stride: 0, hitStart: -1, hitEnd: -1 });

  it('fills every anim from the fallbacks', () => {
    const idle = clip(true);
    const attack = clip(false);
    const all = resolveClips(new Map([['idle', idle], ['attack1', attack]]));
    expect(all).toHaveLength(ANIM_COUNT);
    expect(all[Anim.Special3]).toBe(attack);
    expect(all[Anim.Death]).toBe(idle);
    expect(() => resolveClips(new Map())).toThrow();
  });

  it('puts the strike of the sim on the strike of the clip', () => {
    expect(warpStrike(0.3, 0.3, 0.55)).toBeCloseTo(0.55);
    expect(warpStrike(0, 0.3, 0.55)).toBe(0);
    expect(warpStrike(1, 0.3, 0.55)).toBeCloseTo(1);
    expect(warpStrike(1.3, 0.3, 0.55)).toBe(1);
    expect(warpStrike(0.4, 0, 0.5)).toBe(0.4);
    let last = -1;
    for (let t = 0; t <= 1; t += 0.05) {
      const p = warpStrike(t, 0.7, 0.2);
      expect(p).toBeGreaterThan(last);
      last = p;
    }
  });

  it('moves the walk cycle by the ground covered, backwards when stepping back', () => {
    expect(stridePhase(0, 0.5, 0, 2)).toBeCloseTo(0.25);
    expect(stridePhase(0, -0.5, 0, 2)).toBeCloseTo(-0.25);
    expect(stridePhase(0, 9, 0, 2)).toBe(0);
  });
});

describe('cross-fades of the crowd', () => {
  /** Row -> share of the picture. */
  const shares = (p: KeptPose): Map<number, number> => {
    const old = p.fade * p.fade * (3 - 2 * p.fade);
    return new Map([[p.row, 1 - old], [p.oldRow, old * (1 - p.olderShare)], [p.olderRow, old * p.olderShare]]);
  };
  /** How much of the picture changes when a new clip starts now. */
  const lost = (p: KeptPose): number => {
    const before = shares(p);
    const after = { ...p };
    keepPose(after);
    after.row = 99;
    const now = shares(after);
    return [...before].reduce((sum, [row, share]) => sum + Math.max(0, share - (now.get(row) ?? 0)), 0);
  };

  it('keep the whole picture when a clip interrupts a fade', () => {
    for (let fade = 0; fade <= 1; fade += 0.05) expect(lost({ row: 10, oldRow: 20, olderRow: 30, olderShare: 0, fade })).toBeLessThan(1e-9);
  });

  it('give up the faintest of three poses when it happens again at once', () => {
    let most = 0;
    for (let fade = 0; fade <= 1; fade += 0.05) for (let olderShare = 0; olderShare <= 1; olderShare += 0.05) {
      const p = { row: 10, oldRow: 20, olderRow: 30, olderShare, fade };
      const drop = lost(p);
      expect(drop).toBeLessThanOrEqual(Math.min(...shares(p).values()) + 1e-9);
      most = Math.max(most, drop);
    }
    expect(most).toBeLessThan(0.34);
  });
});

describe('timing against the reference', () => {
  it('flash is over after three to four frames', () => {
    const at = (frame: number): number => flashCurve(Math.max(0, 1 - COMBAT.flashDecay * FIXED_DT * frame));
    expect(at(0)).toBe(1);
    expect(at(1)).toBeGreaterThan(0.9);
    expect(at(4)).toBe(0);
  });

  it('corpses lie at least 11.5 s', () => {
    expect(dissolveAt(11.5, false)).toBe(0);
    expect(dissolveAt(COMBAT.corpseTime + COMBAT.dissolveTime, false)).toBeCloseTo(1, 9);
    expect(dissolveAt(1, true)).toBe(1);
  });

  it('drops land after 0.42 s, hop once and start their beam 0.5 s after launch', () => {
    expect(LOOT.arc).toBeCloseTo(0.42);
    expect(dropHeight(LOOT.arc / 2, LOOT.arc)).toBeGreaterThan(1);
    expect(dropHeight(LOOT.arc, LOOT.arc)).toBeCloseTo(0);
    expect(dropHeight(LOOT.arc + SETTLE / 2, LOOT.arc)).toBeGreaterThan(0.05);
    expect(dropHeight(LOOT.arc + SETTLE, LOOT.arc)).toBeCloseTo(0);
    expect(BEAM_START).toBeGreaterThanOrEqual(0.47);
    expect(BEAM_START).toBeLessThanOrEqual(0.55);
  });

  it('the beam is widest at 67 ms and thin at 400 ms', () => {
    const peak = beamWidth(0.067);
    for (let t = 0; t < 1; t += 0.01) expect(beamWidth(t)).toBeLessThanOrEqual(peak + 1e-9);
    expect(beamWidth(0.4) / peak).toBeLessThanOrEqual(0.4);
    expect(beamWidth(0.4) / peak).toBeGreaterThanOrEqual(0.1);
  });
});

it('every helm, armour and weapon base has a look', () => {
  for (const b of BASES) {
    if (b.slot === 0) expect(WEAPON_BASES as readonly string[]).toContain(b.id);
    if (b.slot === 1 || b.slot === 2) expect(GEAR_LOOKS[b.id], b.id).toBeDefined();
  }
});

describe('weapon trail', () => {
  const drawn = (t: WeaponTrail): number => (t.mesh.geometry as InstancedBufferGeometry).instanceCount;
  it('lives for the strike and at most 0.2 s after it', () => {
    const t = new WeaponTrail(new Group());
    const base = new Vector3(0, 1, 0);
    const tip = new Vector3();
    for (let k = 0; k < 5; k++) t.update(base, tip.set(Math.sin(k), 1, Math.cos(k)), true, 1, FIXED_DT);
    expect(drawn(t)).toBe(1);
    t.update(base, tip, false, 0, 0);
    expect(drawn(t)).toBe(1);
    let life = 0;
    while (drawn(t) && life < 1) {
      t.update(base, tip, false, 0, FIXED_DT);
      life += FIXED_DT;
    }
    expect(life).toBeGreaterThanOrEqual(0.1);
    expect(life).toBeLessThanOrEqual(TRAIL_LIFE + 0.05);
    expect(TRAIL_LIFE).toBeLessThanOrEqual(0.2);
    t.dispose();
  });

  it('is cut by the end of the blade and never reaches beyond it', () => {
    const t = new WeaponTrail(new Group());
    const hilt = new Vector3();
    const tip = new Vector3();
    for (let k = 0; k < 9; k++) {
      const turn = new Vector3(Math.sin(k * 0.35), 0, Math.cos(k * 0.35));
      t.update(hilt.copy(turn).multiplyScalar(0.8), tip.copy(turn).multiplyScalar(1.8), true, 1, FIXED_DT);
    }
    const at = t.mesh.geometry.getAttribute('position');
    const reach = Array.from({ length: t.mesh.geometry.drawRange.count / 4 }, (_, i) => Math.hypot(at.getX(i), at.getZ(i)));
    // The vertices are 32-bit floats: the end of the blade itself is stored as 1.80000008.
    expect(Math.max(...reach)).toBeLessThan(1.8 + 1e-6);
    expect(Math.max(...reach)).toBeGreaterThan(1.6);
    t.dispose();
  });
});

/* ------------------------------------------------------------------------------------------------------- whole view */

interface Setup { w: World; view: ActorsView; layers: Record<'ground' | 'props' | 'actors' | 'fx', Group>; weapons: ActorAssets['weapons']; dispose(): void }
function setup(): Setup {
  const layers = { ground: new Group(), props: new Group(), actors: new Group(), fx: new Group() };
  const assets: ActorAssets = {
    enemies: ENEMY_ASSET.map(buildStandIn), heroes: HERO_ASSET.map(buildStandIn), weapons: new Map(), gear: [null, null], dispose: () => {},
  };
  const { weapons } = assets;
  const w = {
    events: new EventQueue(), time: 0, tick: 0, hitstop: 0, timeScale: 1,
    hero: createHeroSim(), stats: { maxHp: 100 }, enemies: createEnemyPool(), fallen: createFallen(), candles: createCandles(), wisps: createWisps(), level: { stations: [] }, loot: createLootPool(), lootItems: new Map(),
  } as unknown as World;
  const view = createActors({ layers, cam: { camera: new Mesh() } } as never, assets);
  return { w, view, layers, weapons, dispose: () => view.dispose() };
}
/** First instance of the draw with this name: floats of the instance buffer. */
const instances = (g: Group, name: string): { count: number; data: Float32Array } => rowsOf(g.getObjectByName(name) as Mesh);
function rowsOf(mesh: Mesh): { count: number; data: Float32Array } {
  const geometry = mesh.geometry as InstancedBufferGeometry;
  const attr = Object.values(geometry.attributes).find((a) => a instanceof InterleavedBufferAttribute) as InterleavedBufferAttribute;
  return { count: geometry.instanceCount, data: attr.data.array as Float32Array };
}
const tick = (s: Setup, n = 1): void => {
  for (let k = 0; k < n; k++) {
    s.w.tick++;
    s.w.time += FIXED_DT;
    s.view.sync(s.w, 0, FIXED_DT);
    s.w.events.clear();
  }
};
const spawn = (w: World, i: number, x = 1): void => {
  const e = w.enemies;
  e.life[i] = Life.Alive;
  e.type[i] = 0;
  e.scale[i] = 1;
  e.seed[i] = 0.1 + i / 200;
  e.x[i] = e.px[i] = x;
};
const kill = (w: World, i: number): void => {
  const e = w.enemies;
  e.life[i] = Life.Dying;
  e.anim[i] = Anim.Death;
  e.animT[i] = 1;
  e.deathT[i] = 1;
  e.status[i] = 0;
};

describe('actors view', () => {
  /** Angle about the body axis between a bone and its bind pose. */
  const turnOf = (o: Object3D, rest: Quaternion): number => {
    const q = rest.clone().invert().multiply(o.quaternion);
    return 2 * Math.atan2(q.y, q.w);
  };

  it.each([0, 1])('turns the legs of class %i towards the way it runs and holds them there, also in a pause', (classId) => {
    const s = setup();
    const { hero } = s.w;
    const hips = s.layers.actors.children.filter((c) => c.getObjectByName('hips'))[classId]!.getObjectByName('hips')!;
    const rest = hips.quaternion.clone();
    Object.assign(hero, { classId, state: HeroState.Move, anim: Anim.Idle, yaw: 0, pyaw: 0 });
    tick(s, 30);
    const straight = turnOf(hips, rest);
    // The stand-in never turns its hips in a run by itself: whatever is there comes from the view.
    Object.assign(hero, { anim: Anim.Run, vx: Math.sin(0.8) * 6, vz: Math.cos(0.8) * 6 });
    tick(s, 60);
    expect(turnOf(hips, rest) - straight).toBeCloseTo(0.8, 1);
    tick(s, 120);
    expect(turnOf(hips, rest) - straight).toBeCloseTo(0.8, 1);
    const held = hips.quaternion.clone();
    for (let k = 0; k < 60; k++) s.view.sync(s.w, 0, 0);
    expect(hips.quaternion.angleTo(held)).toBeLessThan(1e-3);
    Object.assign(hero, { anim: Anim.Idle, vx: 0, vz: 0 });
    tick(s, 90);
    expect(turnOf(hips, rest)).toBeCloseTo(straight, 2);
    s.dispose();
  });

  it('starts every cross-fade from the pose on the screen, also in the middle of another one', () => {
    const s = setup();
    const { hero } = s.w;
    tick(s, 30);
    const at = { x: 0, y: 0, z: 0 };
    const hand = (): Vector3 => {
      s.view.heroSocket('right', at);
      return new Vector3(at.x, at.y, at.z);
    };
    let jump = 0;
    for (const [k, anim] of [Anim.Death, Anim.Walk, Anim.Attack2, Anim.Run, Anim.Attack1, Anim.Idle, Anim.Attack3].entries()) {
      const before = hand();
      hero.anim = anim;
      hero.animT = 0.45;
      // No time passes: the change alone must not move anything.
      s.view.sync(s.w, 0, 0);
      jump = Math.max(jump, hand().distanceTo(before));
      tick(s, 1 + (k % 4));
    }
    expect(jump).toBeLessThan(1e-3);
    s.dispose();
  });

  it('interpolates the hero and every enemy', () => {
    const s = setup();
    const { hero, enemies } = s.w;
    hero.px = 1;
    hero.x = 2;
    spawn(s.w, 0);
    enemies.px[0] = 3;
    enemies.x[0] = 4;
    s.view.sync(s.w, 0.25, FIXED_DT);
    expect(s.view.hero.x).toBeCloseTo(1.25);
    expect(s.view.drawn).toBe(1);
    expect(instances(s.layers.actors, s.layers.actors.children.find((c) => c.name.startsWith('crowd'))!.name).data[0]).toBeCloseTo(3.25);
    s.dispose();
  });

  it('draws the swing as wide as the skill cuts, however long the blade is', () => {
    const widest = (bladeTo: number): number => {
      const s = setup();
      s.weapons.set('greatsword', { base: 'greatsword', root: new Group(), bladeFrom: 0.3, bladeTo });
      s.view.setEquipment('greatsword', null, null);
      const { hero } = s.w;
      Object.assign(hero, { x: 7, z: -3, px: 7, pz: -3, state: HeroState.Attack, slot: 0, anim: SKILLS[0]![0]!.steps[0]!.anim });
      const { geometry } = s.layers.fx.getObjectByName('weapon trail') as Mesh;
      const at = geometry.getAttribute('position');
      let reach = 0;
      for (let t = 0; t <= 1; t += 0.03) {
        hero.animT = t;
        tick(s);
        if ((geometry as InstancedBufferGeometry).instanceCount) reach = Math.max(reach, Math.hypot(at.getX(2) - hero.x, at.getZ(2) - hero.z));
      }
      s.dispose();
      return reach;
    };
    const short = widest(0.6);
    expect(short).toBeGreaterThan(0.5);
    expect(short).toBeLessThan(1.6);
    for (const long of [2.2, 3]) expect(Math.abs(widest(long) - 1.9), `blade of ${long} m`).toBeLessThan(0.2);
  });

  it('lifts the leaping hero with his weapon hand and his shell off the ground, not the place under him', () => {
    const s = setup();
    const { hero } = s.w;
    const hand = { x: 0, y: 0, z: 0 };
    hero.barrier = 30;
    tick(s, 2);
    s.view.heroSocket('right', hand);
    const low = hand.y;
    const shell = s.layers.fx.getObjectByName('barrier shell')!;
    const middle = shell.position.y;
    hero.py = 1;
    hero.y = 1.6;
    s.view.sync(s.w, 0.5, 0);
    s.view.heroSocket('right', hand);
    expect(hand.y - low).toBeCloseTo(1.3);
    expect(shell.position.y - middle).toBeCloseTo(1.3);
    expect([s.view.hero.x, s.view.hero.z]).toEqual([hero.x, hero.z]);
    s.dispose();
  });

  it('draws every hero a second time for the places where something covers him, and lets this copy throw his shadow', () => {
    const s = setup();
    const bodies: SkinnedMesh[] = [];
    s.layers.actors.traverse((o) => { if ((o as SkinnedMesh).isSkinnedMesh) bodies.push(o as SkinnedMesh); });
    const behind = bodies.filter((b) => (b.material as Material).depthFunc === GreaterDepth);
    expect(behind).toHaveLength(HERO_ASSET.length);
    for (const copy of behind) {
      const own = copy.parent as SkinnedMesh;
      expect(copy.skeleton).toBe(own.skeleton);
      // The whole body, in his own order.
      const { index, drawRange } = copy.geometry;
      expect(Array.from(index!.array.slice(0, drawRange.count))).toEqual(Array.from(own.geometry.index!.array));
      expect([copy.castShadow, copy.receiveShadow, (copy.material as Material).depthWrite, (copy.material as Material).blending]).toEqual([true, false, false, CustomBlending]);
      // One mesh per hero in the shadow maps: neither the body nor a piece of gear may be drawn there again.
      const others = bodies.filter((b) => b !== copy && b.skeleton === own.skeleton);
      expect(others.map((b) => [b.castShadow, b.receiveShadow])).toEqual([[false, true], [false, true], [false, true]]);
      expect(others.filter((b) => b.visible), 'empty slots are no draws').toEqual([own]);
    }
    s.dispose();
  });

  it('never shows a hero through his own body: the hidden copy is drawn with the solid things, before him and what he holds', () => {
    const s = setup();
    s.view.setEquipment('greatsword', null, null);
    const order = (hidden: boolean): number[] => {
      const found: number[] = [];
      s.layers.actors.traverse((o) => {
        const mesh = o as SkinnedMesh;
        if (mesh.isSkinnedMesh && mesh.name.endsWith('behind something') === hidden) found.push(mesh.renderOrder);
      });
      expect(found.length).toBeGreaterThan(0);
      return found;
    };
    // The level, the crowd and the ground are at 0 and 1.
    expect(Math.min(...order(true))).toBeGreaterThan(1);
    expect(Math.min(...order(false))).toBeGreaterThan(Math.max(...order(true)));
    s.layers.actors.traverse((o) => {
      if (o.name.endsWith('behind something')) expect(((o as Mesh).material as Material).transparent, 'three.js would draw it after him').toBe(false);
    });
    s.dispose();
  });

  it('takes the flash of a struck body down with the setting', () => {
    const lit = (flashes: number): number => {
      U.flashes.value = flashes;
      const s = setup();
      spawn(s.w, 0);
      s.w.enemies.flash[0] = 1;
      tick(s);
      const { data } = instances(s.layers.actors, s.layers.actors.children.find((c) => c.name.startsWith('crowd'))!.name);
      s.dispose();
      U.flashes.value = 1;
      return data[8]!;
    };
    expect(lit(0.15) / lit(1)).toBeCloseTo(0.15);
  });

  it('shares out the light of the hit flashes when a whole pack is struck at once', () => {
    const light = (n: number): number => {
      const s = setup();
      for (let i = 0; i < n; i++) {
        spawn(s.w, i, i * 0.5);
        s.w.enemies.flash[i] = 1;
      }
      tick(s);
      const { data } = instances(s.layers.actors, s.layers.actors.children.find((c) => c.name.startsWith('crowd'))!.name);
      let sum = 0;
      for (let i = 0; i < n; i++) sum += data[i * 24 + 8]!;
      s.dispose();
      return sum;
    };
    expect(light(1)).toBeCloseTo(1);
    expect(light(3)).toBeCloseTo(3);
    expect(light(16)).toBeCloseTo(3);
  });

  it('hardly flashes the boss, who is hit all the time and fills a fifth of the picture', () => {
    const s = setup();
    spawn(s.w, 0, 0);
    spawn(s.w, 1, 3);
    s.w.enemies.type[1] = EnemyType.Boss;
    s.w.enemies.tier[1] = Tier.Boss;
    s.w.enemies.flash[0] = s.w.enemies.flash[1] = 1;
    tick(s);
    const drawn = s.layers.actors.children.filter((c) => c.name.startsWith('crowd')).map((c) => rowsOf(c as Mesh)).filter((r) => r.count > 0);
    const [husk, boss] = drawn.map((r) => r.data[8]!);
    expect(husk).toBeCloseTo(1);
    expect(boss).toBeLessThan(0.4);
    s.dispose();
  });

  it('lights an elite with the crimson of danger, and the puppet of the yard with nothing', () => {
    const rim = (type: number): number => {
      const s = setup();
      spawn(s.w, 0);
      Object.assign(s.w.enemies.type, [type]);
      s.w.enemies.tier[0] = Tier.Elite;
      tick(s, 2);
      const row = s.layers.actors.children.filter((c) => c.name.startsWith('crowd')).map((c) => rowsOf(c as Mesh)).find((r) => r.count > 0)!;
      s.dispose();
      return row.data[16]!;
    };
    expect(rim(EnemyType.Husk)).toBeGreaterThan(0.1);
    expect(rim(EnemyType.Puppet)).toBe(0);
  });

  it('burns every great enemy lower than a husk, so that the flames never cover what his arms announce', () => {
    const s = setup();
    [EnemyType.Husk, EnemyType.Boss, EnemyType.Wright].forEach((type, i) => {
      spawn(s.w, i, i * 3);
      s.w.enemies.type[i] = type;
      s.w.enemies.tier[i] = type === EnemyType.Husk ? Tier.Normal : Tier.Boss;
      s.w.enemies.status[i] = Status.Burn;
    });
    tick(s, 90);
    const drawn = s.layers.actors.children.filter((c) => c.name.startsWith('crowd')).map((c) => rowsOf(c as Mesh)).filter((r) => r.count > 0);
    const [husk, ...great] = drawn.map((r) => r.data[14]!);
    expect(husk).toBeCloseTo(1);
    expect(great).toHaveLength(2);
    for (const burn of great) expect(burn).toBeCloseTo(0.45);
    s.dispose();
  });

  it('puts out the light of a dead body at once, but the candles of Wystan only when he shuts the lid', () => {
    const lit = (type: number, seconds: number): number => {
      const s = setup();
      spawn(s.w, 0);
      s.w.enemies.type[0] = type;
      s.w.enemies.tier[0] = Tier.Boss;
      kill(s.w, 0);
      s.w.enemies.deathT[0] = seconds;
      tick(s);
      const row = s.layers.actors.children.filter((c) => c.name.startsWith('crowd')).map((c) => rowsOf(c as Mesh)).find((r) => r.count > 0)!;
      s.dispose();
      return row.data[20]!;
    };
    expect(lit(EnemyType.Boss, 1)).toBe(0);
    const shut = WRIGHT_AI.deathShakes[1];
    expect(lit(EnemyType.Wright, shut - 0.1)).toBeCloseTo(lit(EnemyType.Wright, 0.05));
    expect(lit(EnemyType.Wright, 0.05)).toBeGreaterThan(0.3);
    expect(lit(EnemyType.Wright, shut + 1)).toBe(0);
  });

  it('keeps corpses when the sim reuses their slots, up to a fixed number', () => {
    const s = setup();
    const { w } = s;
    for (let round = 0; round < 60; round++) {
      spawn(w, 0);
      w.enemies.seed[0] = 0.01 + round / 100;
      tick(s);
      kill(w, 0);
      tick(s);
    }
    w.enemies.life[0] = Life.Free;
    tick(s, 60 * 2);
    expect(s.view.drawn).toBeLessThanOrEqual(CORPSES);
    expect(s.view.drawn).toBeGreaterThan(CORPSES * 0.8);
    tick(s, Math.ceil((COMBAT.corpseTime + COMBAT.dissolveTime) / FIXED_DT));
    expect(s.view.drawn).toBe(0);
    s.dispose();
  });

  it('lets bodies killed while frozen fall apart at once', () => {
    const s = setup();
    spawn(s.w, 0);
    s.w.enemies.status[0] = Status.Frozen;
    tick(s, 20);
    kill(s.w, 0);
    s.w.enemies.deathT[0] = 0;
    tick(s);
    expect(s.view.drawn).toBe(1);
    s.w.enemies.deathT[0] = 0.7;
    tick(s);
    expect(s.view.drawn).toBe(0);
    s.dispose();
  });

  it('leaves the stub of a Taperling that was killed while frozen: the wick of its lump stands on it', () => {
    const s = setup();
    spawn(s.w, 0);
    s.w.enemies.type[0] = EnemyType.Taperling;
    s.w.enemies.status[0] = Status.Frozen;
    tick(s, 20);
    kill(s.w, 0);
    s.w.enemies.deathT[0] = 0.7;
    tick(s);
    expect(s.view.drawn).toBe(1);
    s.dispose();
  });

  it('holds still in a pause', () => {
    const s = setup();
    spawn(s.w, 0);
    tick(s);
    kill(s.w, 0);
    tick(s);
    s.w.enemies.life[0] = Life.Free;
    tick(s);
    for (let k = 0; k < 60 * 20; k++) s.view.sync(s.w, 0, FIXED_DT);
    expect(s.view.drawn).toBe(1);
    s.dispose();
  });

  it('shows drops, their beams and the streak of a pickup, and hides filtered ones', () => {
    const s = setup();
    const l = s.w.loot;
    l.active[0] = l.used = 1;
    l.kind[0] = LootKind.Item;
    l.rarity[0] = Rarity.Legendary;
    l.arc[0] = LOOT.arc;
    l.t[0] = 0.3;
    tick(s);
    expect(instances(s.layers.fx, 'loot beams').count).toBe(0);
    l.t[0] = 0.6;
    tick(s);
    expect(instances(s.layers.fx, 'loot beams').count).toBe(1);
    l.hidden[0] = 1;
    tick(s);
    expect(instances(s.layers.fx, 'loot beams').count).toBe(0);
    l.active[0] = l.used = 0;
    s.w.events.push(Ev.LootPickup, 0, Rarity.Legendary, 1, 1, 0, 0, 1, LootKind.Item);
    tick(s, 3);
    expect(instances(s.layers.fx, 'loot streaks').count).toBe(1);
    tick(s, 20);
    expect(instances(s.layers.fx, 'loot streaks').count).toBe(0);
    s.dispose();
  });

  it('survives every state, a full pool and a class change, and leaves empty layers', () => {
    const s = setup();
    const { w } = s;
    for (let i = 0; i < CAP.enemies; i++) {
      spawn(w, i, (i % 10) - 5);
      w.enemies.type[i] = i % ENEMY_ASSET.length;
      w.enemies.anim[i] = i % ANIM_NAMES.length;
      w.enemies.tier[i] = i % 4;
      w.enemies.affix[i] = 1 << (i % 8);
    }
    for (const classId of [0, 1]) {
      w.hero.classId = classId;
      for (let slot = 0; slot < SKILLS[classId]!.length; slot++) {
        w.hero.state = HeroState.Attack;
        w.hero.slot = slot;
        w.hero.anim = SKILLS[classId]![slot]!.steps[0]?.anim ?? Anim.Idle;
        for (let t = 0; t <= 1; t += 0.1) {
          w.hero.animT = t;
          tick(s);
        }
      }
    }
    expect(s.view.drawn).toBe(CAP.enemies);
    const at = { x: NaN, y: NaN, z: NaN };
    s.view.heroSocket('right', at);
    expect(Number.isFinite(at.x + at.y + at.z)).toBe(true);
    s.dispose();
    for (const layer of Object.values(s.layers)) expect(layer.children).toHaveLength(0);
  });
});
