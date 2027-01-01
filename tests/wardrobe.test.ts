import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, type BufferAttribute, type InstancedBufferGeometry, type Material, type Mesh, type SkinnedMesh, type Texture } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bodyRange, DEFAULT_SHAPE, GEAR_BASES, GEAR_HEROES, GEAR_ROOM, GEAR_SHAPES, GEAR_SLOTS, pieceTriangles, shapeOf, type GearFile, type GearSlotId } from '@/contracts/gear';
import { buildStandIn, HERO_ASSET, loadCharacter, type ActorAssets, type CharacterAsset } from '@/game/render/character-loader';
import { GEAR_LOOKS } from '@/game/render/gear';
import { closeGear, loadGearFile, type GearModel } from '@/game/render/gear-loader';
import { HeroShell } from '@/game/render/hero-shell';
import { HeroView } from '@/game/render/hero-view';
import { GearSlot, Wardrobe, type GearSource } from '@/game/render/wardrobe';
import { createFallen } from '@/game/sim/fallen';
import { createEnemyPool, createHeroSim, type World } from '@/game/sim/world';

const ASSETS = join(import.meta.dirname, '../public/assets');
const isGlow = (m: GearModel): boolean => m.pictures.glow !== null;

/* ------------------------------------------------------------------------------------------------------------- shapes */

it('every helm and every chest has a shape on both heroes, and a shape is never borrowed twice', () => {
  for (const hero of GEAR_HEROES) for (const slot of GEAR_SLOTS) {
    for (const base of GEAR_BASES[slot]) {
      const shape = GEAR_SHAPES[hero][base]!;
      expect(GEAR_BASES[slot], `${hero} ${base}`).toContain(shape);
      expect(GEAR_SHAPES[hero][shape], `${hero} ${base}`).toBe(shape);
      expect(GEAR_LOOKS[base]).toBeDefined();
    }
    expect(shapeOf(hero, slot, null)).toBe(DEFAULT_SHAPE[hero][slot]);
    expect(shapeOf(hero, slot, 'something else')).toBe(DEFAULT_SHAPE[hero][slot]);
  }
  expect(Object.keys(GEAR_SHAPES.penitent).sort()).toEqual(GEAR_SLOTS.flatMap((s) => GEAR_BASES[s]).sort());
});

/* ------------------------------------------------------------------------------------------------------------ one slot */

type Bitmap = ImageBitmap & { closed: number };
const image = (width: number): Bitmap => {
  const i = { width, height: width, closed: 0, close: () => { i.closed++; } };
  return i;
};
const bitmaps = (m: GearModel): Bitmap[] => Object.values(m.pictures).filter((p) => p !== null) as Bitmap[];
/** A piece of `triangles` triangles with numbers that name it. */
function model(slot: GearSlotId, triangles: number, mark: number, glows = false): GearModel {
  const n = triangles + 2;
  const { picture } = GEAR_ROOM[slot];
  const index = new Uint16Array(triangles * 3);
  for (let i = 0; i < triangles; i++) index.set([i, i + 1, i + 2], i * 3);
  return {
    name: `${mark}`, position: new Float32Array(n * 3).fill(mark), normal: new Float32Array(n * 3).fill(1), uv: new Float32Array(n * 2), joints: new Uint32Array(n * 4).fill(mark % 5),
    weights: new Float32Array(n * 4).fill(0.25), index,
    pictures: { colour: image(picture), orm: image(picture), normal: image(picture), glow: glows ? image(256) : null },
  };
}

describe('a slot', () => {
  it('takes fifty pieces without a new buffer or texture', () => {
    const slot = new GearSlot('helm');
    const { geometry, surface } = slot;
    const things = (): unknown[] => [geometry.index, ...Object.values(geometry.attributes), ...Object.values(geometry.attributes).map((a) => (a as BufferAttribute).array), surface.map, surface.roughnessMap, surface.normalMap, surface.emissiveMap];
    const first = things();
    const { version } = surface;
    let last: GearModel | null = null;
    for (let k = 1; k <= 50; k++) {
      const m = model('helm', 10 + k * 40, k, k % 2 === 0);
      slot.write(m);
      if (last) expect(bitmaps(last).every((p) => p.closed === 1)).toBe(true);
      last = m;
      expect(things().every((t, i) => t === first[i])).toBe(true);
      expect(geometry.getAttribute('position').getX(0)).toBe(k);
      expect((surface.map as Texture).image).toBe(m.pictures.colour);
      // No light of the piece before.
      expect((surface.emissiveMap as Texture).image === m.pictures.glow).toBe(isGlow(m));
      expect(((surface.emissiveMap as Texture).image as ImageBitmap).width).toBe(256);
    }
    expect(surface.version).toBe(version);
    expect(bitmaps(last!).some((p) => p.closed)).toBe(false);
    slot.dispose();
    expect(bitmaps(last!).every((p) => p.closed === 1)).toBe(true);
  });

  it('takes pictures that have nothing to close, as Safari 16 makes them', () => {
    const slot = new GearSlot('helm');
    const img = (width: number): HTMLImageElement => ({ width, height: width }) as HTMLImageElement;
    const old = (mark: number): GearModel => ({ ...model('helm', 5, mark), pictures: { colour: img(512), orm: img(512), normal: img(512), glow: img(256) } });
    slot.write(old(1));
    slot.write(old(2));
    expect(slot.geometry.getAttribute('position').getX(0)).toBe(2);
    slot.dispose();
    expect(() => closeGear(old(3))).not.toThrow();
  });

  it('keeps whole-number buffers in the width that WebGPU has, or three would put another array in their place', () => {
    const slot = new GearSlot('chest');
    expect(slot.geometry.getAttribute('skinIndex').array).toBeInstanceOf(Uint32Array);
    expect(slot.geometry.index!.array).toBeInstanceOf(Uint16Array);
    // An array that three did replace is still the one that is written.
    const joints = slot.geometry.getAttribute('skinIndex') as BufferAttribute;
    joints.array = new Uint32Array(joints.array);
    slot.write(model('chest', 5, 3));
    expect(joints.array[0]).toBe(3);
    slot.dispose();
  });
});

/* --------------------------------------------------------------------------------------------------------- a hero */

/** The stand-ins cut like the real bodies: enough of a gear.json to put things on. */
function gearOf(classId: number, body: CharacterAsset): GearFile {
  const triangles = body.meshes[0]!.geometry.index!.count / 3;
  return classId === 0
    ? { version: 1, hero: 'penitent', triangles, parts: [['helm', 40], ['body', triangles - 90], ['coat', 50]], cuts: { helm: 40, chest: triangles - 50 }, pieces: {
      coif: { slot: 'helm', cut: 'helm', triangles: 30, tail: { triangles: 10, with: ['hauberk'] } }, crown_nails: { slot: 'helm', cut: 'helm', triangles: 25 },
      hauberk: { slot: 'chest', cut: 'chest', triangles: 60 }, robe_mourner: { slot: 'chest', cut: 'chest', triangles: 70 },
    } }
    : { version: 1, hero: 'rimebinder', triangles, parts: [['crown', 20], ['body', triangles - 60], ['collar', 40]], cuts: { crown: 20, collar: triangles - 40 }, pieces: {
      coif: { slot: 'helm', cut: 'crown', triangles: 0 }, mantle_frost: { slot: 'chest', cut: 'collar', triangles: 80 },
    } };
}
/** Files that come when the test says so. */
class Shelf implements GearSource {
  readonly asked: string[] = [];
  readonly lost = new Set<string>();
  readonly broken = new Set<string>();
  readonly made = new Map<string, GearModel>();
  private readonly held = new Map<string, () => void>();
  slow = false;
  async fetch(classId: number, shape: string): Promise<ArrayBuffer> {
    const key = `${classId} ${shape}`;
    this.asked.push(key);
    if (this.slow) await new Promise<void>((go) => this.held.set(key, go));
    if (this.lost.has(key)) throw new Error('lost on the way');
    return new ArrayBuffer(8);
  }
  async read(classId: number, shape: string, piece: GearFile['pieces'][string]): Promise<GearModel> {
    if (this.broken.has(`${classId} ${shape}`)) throw new Error('has no index');
    const m = model(piece.slot, piece.triangles, 1 + this.made.size);
    this.made.set(`${classId} ${shape}`, m);
    return m;
  }
  async bring(key: string): Promise<void> {
    this.held.get(key)!();
    await settle();
  }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

interface Setup { w: World; view: HeroView; shelf: Shelf; fx: Group; parent: Group; heroes: CharacterAsset[]; gear: GearFile[]; frame(): void; dispose(): void }
function setup(): Setup {
  const heroes = HERO_ASSET.map(buildStandIn);
  const gear = heroes.map((b, i) => gearOf(i, b));
  const [parent, fx] = [new Group(), new Group()];
  const shelf = new Shelf();
  const of = vi.spyOn(Wardrobe, 'of').mockImplementation((assets, arrived) => new Wardrobe(assets.gear, shelf, arrived));
  const assets: ActorAssets = { enemies: [], heroes, weapons: new Map(), gear, dispose() {} };
  const view = new HeroView(parent, fx, assets);
  of.mockRestore();
  const w = { tick: 0, hero: createHeroSim(), fallen: createFallen(), enemies: createEnemyPool(0), stats: { maxHp: 100 } } as unknown as World;
  return { w, view, shelf, fx, parent, heroes, gear, frame: () => { w.tick++; view.sync(w, 1, 0.016); }, dispose: () => view.dispose() };
}
const child = (c: CharacterAsset, name: string): SkinnedMesh => c.meshes[0]!.children.find((o) => o.name.endsWith(name)) as SkinnedMesh;
/** What of a hero is drawn: triangles of body, helm, chest, and of the shell that stands for all three. */
function drawn(s: Setup, classId: number): { body: [number, number]; helm: number; chest: number; shell: number } {
  const c = s.heroes[classId]!;
  const count = (m: SkinnedMesh): number => (m.visible ? m.geometry.drawRange.count / 3 : 0);
  const { start, count: n } = c.meshes[0]!.geometry.drawRange;
  const end = Math.min((start + n) / 3, s.gear[classId]!.triangles);
  return { body: [start / 3, end], helm: count(child(c, 'gear helm')), chest: count(child(c, 'gear chest')), shell: child(c, 'behind something').geometry.drawRange.count / 3 };
}

describe('a hero', () => {
  let s: Setup;
  let warned: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    s = setup();
  });
  afterEach(() => {
    s.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const wear = async (helm: string | null, chest: string | null): Promise<void> => {
    s.view.setEquipment(null, helm, chest);
    s.frame();
    await s.view.ready();
    s.frame();
  };

  it('is drawn once, in any combination of gear, also in his shadow and his outline', async () => {
    for (const classId of [0, 1]) {
      s.w.hero.classId = classId;
      const hero = GEAR_HEROES[classId]!;
      const gear = s.gear[classId]!;
      for (const helm of [null, ...GEAR_BASES.helm]) for (const chest of [null, ...GEAR_BASES.chest]) {
        await wear(helm, chest);
        // A shape without a model in gear.json is today's look.
        const shape = (slot: GearSlotId, base: string | null): string => (gear.pieces[shapeOf(hero, slot, base)] ? shapeOf(hero, slot, base) : DEFAULT_SHAPE[hero][slot]);
        const now = { helm: shape('helm', helm), chest: shape('chest', chest) };
        expect(s.view.shown, `${hero} ${helm} ${chest}`).toEqual(now);
        const { start, end } = bodyRange(gear, now.helm, now.chest);
        const of = (own: string, other: string): number => (gear.pieces[own] ? pieceTriangles(gear.pieces[own], other) : 0);
        const want = { body: [start, end], helm: of(now.helm, now.chest), chest: of(now.chest, now.helm) };
        expect(drawn(s, classId), `${hero} ${helm} ${chest}`).toEqual({ ...want, shell: end - start + want.helm + want.chest });
      }
    }
    expect(warned).not.toHaveBeenCalled();
  });

  it('puts the same surface into his shell as into the slots', async () => {
    await wear('coif', 'hauberk');
    const shell = child(s.heroes[0]!, 'behind something').geometry;
    const { index, drawRange } = shell;
    const position = shell.getAttribute('position');
    const at = (k: number): number => position.getX(index!.getX(k));
    const mark = (key: string): number => s.shelf.made.get(key)!.position[0]!;
    expect([at(drawRange.count - 1), at(drawRange.count - 60 * 3 - 1)]).toEqual([mark('0 hauberk'), mark('0 coif')]);
    // The poses that an evade leaves behind are of the same clothes.
    const ghosts = s.fx.children.filter((c) => c.name === 'afterimages') as Mesh<InstancedBufferGeometry>[];
    expect(ghosts).toHaveLength(HERO_ASSET.length);
    expect(ghosts[0]!.geometry.drawRange).toBe(drawRange);
    expect(ghosts[0]!.geometry.index).toBe(index);
  });

  it('keeps on what he wears until the new piece is there', async () => {
    await wear(null, 'hauberk');
    s.shelf.slow = true;
    s.view.setEquipment(null, null, 'robe_mourner');
    s.frame();
    expect(s.view.shown.chest).toBe('hauberk');
    expect(drawn(s, 0).chest).toBe(60);
    // The other slot does not wait for it.
    s.view.setEquipment(null, null, 'robe_mourner');
    await s.shelf.bring('0 robe_mourner');
    s.frame();
    expect(s.view.shown.chest).toBe('robe_mourner');
    expect(drawn(s, 0).chest).toBe(70);
  });

  it('is not changed by a piece that comes after he has put on something else', async () => {
    s.shelf.slow = true;
    s.view.setEquipment(null, 'coif', null);
    s.frame();
    s.view.setEquipment(null, 'crown_nails', null);
    s.frame();
    await s.shelf.bring('0 crown_nails');
    s.frame();
    await s.shelf.bring('0 coif');
    s.frame();
    expect(s.view.shown.helm).toBe('crown_nails');
    expect(bitmaps(s.shelf.made.get('0 coif')!).every((p) => p.closed === 1)).toBe(true);
    // The file is kept, the decoded piece is not.
    s.shelf.slow = false;
    await wear('coif', null);
    expect(s.view.shown.helm).toBe('coif');
    expect(s.shelf.asked.filter((k) => k === '0 coif')).toHaveLength(1);
  });

  it('wears today\'s look instead of a piece that is lost, says so once, and asks again when it is put on again', async () => {
    s.shelf.lost.add('0 hauberk');
    await wear('coif', 'hauberk');
    for (let k = 0; k < 5; k++) s.frame();
    expect(s.view.shown).toEqual({ helm: 'coif', chest: 'plate_penitent' });
    // Without the hauberk there is nothing for the cape of the coif to lie on.
    expect(drawn(s, 0)).toMatchObject({ helm: 20, chest: 0 });
    expect(warned).toHaveBeenCalledTimes(1);
    s.shelf.lost.clear();
    await wear('coif', null);
    await wear('coif', 'hauberk');
    expect(s.view.shown.chest).toBe('hauberk');
  });

  it('puts a lost piece on by itself when the background gets its file after all', async () => {
    s.shelf.lost.add('0 hauberk');
    await wear('coif', 'hauberk');
    expect(s.view.shown.chest).toBe('plate_penitent');
    // Still away when the other files are fetched, and there with the next level.
    s.view.prefetch();
    await settle();
    s.frame();
    expect(s.view.shown.chest).toBe('plate_penitent');
    s.shelf.lost.clear();
    s.shelf.asked.length = 0;
    s.view.prefetch();
    await settle();
    // Only what has not come is asked for.
    expect(s.shelf.asked).toEqual(['0 hauberk']);
    s.frame();
    await s.view.ready();
    s.frame();
    expect([s.view.shown.chest, drawn(s, 0).chest]).toEqual(['hauberk', 60]);
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it('does not try a broken piece again with every level', async () => {
    s.shelf.broken.add('0 hauberk');
    await wear('coif', 'hauberk');
    for (let k = 0; k < 3; k++) {
      s.view.prefetch();
      await settle();
      s.frame();
      await s.view.ready();
    }
    expect(s.view.shown).toEqual({ helm: 'coif', chest: 'plate_penitent' });
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it('lets one level wait for a piece that hangs, and no other', async () => {
    vi.useFakeTimers();
    s.shelf.slow = true;
    s.view.setEquipment(null, null, 'hauberk');
    s.frame();
    const level = async (): Promise<boolean> => {
      let open = false;
      void s.view.ready().then(() => { open = true; });
      await vi.advanceTimersByTimeAsync(0);
      return open;
    };
    expect(await level()).toBe(false);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await level()).toBe(true);
    // The other files do not queue for ever behind the two that hang now.
    s.view.prefetch();
    expect(s.shelf.asked).toEqual(['0 hauberk', '0 coif']);
    s.shelf.slow = false;
    await vi.advanceTimersByTimeAsync(24_000);
    await settle();
    expect(s.shelf.asked).toContain('1 mantle_frost');
    // It comes after all, and is waited for like any other when he puts it on the next time.
    await s.shelf.bring('0 hauberk');
    s.frame();
    expect(s.view.shown.chest).toBe('hauberk');
    await wear(null, 'robe_mourner');
    s.view.setEquipment(null, null, 'hauberk');
    s.frame();
    await s.view.ready();
    s.frame();
    expect(s.view.shown.chest).toBe('hauberk');
  });

  it('writes nothing when he puts on what he wears', async () => {
    await wear('coif', 'hauberk');
    const { index } = child(s.heroes[0]!, 'behind something').geometry;
    const { version } = index!;
    for (let k = 0; k < 3; k++) await wear('coif', 'hauberk');
    expect(index!.version).toBe(version);
    // Another item of the same shape has another colour.
    await wear('coif', 'plate_penitent');
    expect(index!.version).toBeGreaterThan(version);
  });

  it('closes a piece that comes when the view is gone', async () => {
    s.shelf.slow = true;
    s.view.setEquipment(null, 'coif', null);
    s.frame();
    s.dispose();
    await s.shelf.bring('0 coif');
    expect(bitmaps(s.shelf.made.get('0 coif')!).every((p) => p.closed === 1)).toBe(true);
    s = setup();
  });

  it('waits for the change of class before he dresses, and for the clothes of the new one before he goes', async () => {
    await wear(null, 'hauberk');
    s.shelf.slow = true;
    // The game says what the new class wears before it says that it is the new class.
    s.view.setEquipment(null, null, 'mantle_frost');
    s.w.hero.classId = 1;
    s.frame();
    const seen = (): number => s.heroes.findIndex((c) => c.root.visible);
    expect([seen(), drawn(s, 0).chest]).toEqual([0, 60]);
    await s.shelf.bring('1 mantle_frost');
    s.frame();
    expect([seen(), s.view.shown.chest, drawn(s, 1).chest]).toEqual([1, 'mantle_frost', 80]);
    // And back: the place of the chest holds the other hero's now.
    s.shelf.slow = false;
    s.w.hero.classId = 0;
    await wear(null, 'hauberk');
    expect([seen(), s.view.shown.chest, drawn(s, 0).chest]).toEqual([0, 'hauberk', 60]);
  });

  it('does not let a piece that hangs hold up the change of class', async () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    s.shelf.slow = true;
    s.view.setEquipment(null, null, 'mantle_frost');
    s.w.hero.classId = 1;
    s.frame();
    now += 5000;
    s.frame();
    expect(s.heroes[1]!.root.visible).toBe(true);
    expect(s.view.shown.chest).toBe('robe_mourner');
    await s.shelf.bring('1 mantle_frost');
    s.frame();
    expect(s.view.shown.chest).toBe('mantle_frost');
  });

  it('never shows a piece of the other hero while his own is on its way', async () => {
    await wear(null, 'hauberk');
    s.w.hero.classId = 1;
    await wear(null, 'mantle_frost');
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    s.shelf.slow = true;
    s.w.hero.classId = 0;
    s.view.setEquipment(null, null, 'robe_mourner');
    s.frame();
    now += 5000;
    s.frame();
    // He wore the hauberk when he left, but its place has the mantle now.
    expect([s.view.shown.chest, drawn(s, 0).chest]).toEqual(['plate_penitent', 0]);
    expect(drawn(s, 0).body).toEqual([0, s.gear[0]!.triangles]);
  });

  it('makes nothing new for the GPU in fifty changes', async () => {
    const things = (): unknown[] => {
      const out: unknown[] = [];
      for (const c of s.heroes) c.root.traverse((o) => {
        const m = o as SkinnedMesh;
        if (!m.isMesh) return;
        out.push(m, m.geometry, m.geometry.index, m.material, (m.material as Material).version, ...Object.values(m.geometry.attributes));
      });
      return out;
    };
    const first = things();
    for (let k = 0; k < 50; k++) {
      s.w.hero.classId = k % 5 === 4 ? 1 : 0;
      await wear(GEAR_BASES.helm[k % 6]!, GEAR_BASES.chest[(k * 5) % 6]!);
    }
    const last = things();
    expect(last).toHaveLength(first.length);
    expect(last.every((t, i) => t === first[i])).toBe(true);
  });

  it('gives the bodies back whole', async () => {
    await wear('coif', 'hauberk');
    const body = s.heroes[0]!.meshes[0]!;
    s.dispose();
    expect(body.children).toEqual([]);
    expect([body.geometry.drawRange.start, body.geometry.drawRange.count]).toEqual([0, Infinity]);
    s = setup();
  });

  it('fetches his own pieces before those of the other class, one at a time and once', async () => {
    s.w.hero.classId = 1;
    s.frame();
    s.shelf.slow = true;
    s.view.prefetch();
    s.view.prefetch();
    expect(s.shelf.asked).toEqual(['1 mantle_frost']);
    s.shelf.slow = false;
    await s.shelf.bring('1 mantle_frost');
    expect(s.shelf.asked).toEqual(['1 mantle_frost', '0 coif', '0 crown_nails', '0 hauberk', '0 robe_mourner']);
  });
});

/** A small generator with a seed: the same run every time. */
const dice = (seed: number) => (n: number): number => (seed = (seed * 16807) % 2147483647) % n;

it('ends in what he wears and closes every picture once, whatever comes in which order', async () => {
  const roll = dice(11);
  let now = 1;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (let game = 0; game < 24; game++) {
    const waiting: (() => void)[] = [];
    const made: Bitmap[] = [];
    const lossy = game % 3 === 2;
    const wait = (): Promise<void> => new Promise((go) => waiting.push(go));
    const heroes = HERO_ASSET.map(buildStandIn);
    const gear = heroes.map((b, i) => gearOf(i, b));
    let wardrobe!: Wardrobe;
    const of = vi.spyOn(Wardrobe, 'of').mockImplementation((assets, arrived) => (wardrobe = new Wardrobe(assets.gear, {
      async fetch() {
        await wait();
        if (lossy && roll(6) === 0) throw new Error('lost');
        return new ArrayBuffer(8);
      },
      async read(_, __, piece) {
        await wait();
        const m = model(piece.slot, piece.triangles, 1 + roll(200), roll(2) === 0);
        made.push(...bitmaps(m));
        return m;
      },
    }, arrived)));
    const view = new HeroView(new Group(), new Group(), { enemies: [], heroes, weapons: new Map(), gear, dispose() {} });
    of.mockRestore();
    const w = { tick: 0, hero: createHeroSim(), fallen: createFallen(), enemies: createEnemyPool(0), stats: { maxHp: 100 } } as unknown as World;
    const frame = (): void => { w.tick++; view.sync(w, 1, 0.016); };
    const bases: Record<GearSlotId, string | null> = { helm: null, chest: null };
    view.prefetch();
    for (let k = 0; k < 120; k++) {
      if (roll(3) === 0) {
        for (const slot of GEAR_SLOTS) bases[slot] = [null, ...GEAR_BASES[slot]][roll(7)]!;
        view.setEquipment(null, bases.helm, bases.chest);
      }
      if (roll(9) === 0) w.hero.classId = 1 - w.hero.classId;
      if (roll(20) === 0) view.prefetch();
      while (waiting.length && roll(2)) waiting.splice(roll(waiting.length), 1)[0]!();
      await settle();
      // Now and then a pause in which the old hero gives up waiting for the clothes of the new one.
      now += roll(40) === 0 ? 900 : 16;
      frame();
      const c = heroes.findIndex((h) => h.root.visible);
      const { helm, chest } = view.shown;
      const own = gear[c]!;
      const of = (a: string, b: string): number => (own.pieces[a]?.triangles ? pieceTriangles(own.pieces[a], b) : 0);
      const { start, end } = bodyRange(own, helm, chest);
      const parts = { helm: of(helm, chest), chest: of(chest, helm) };
      expect(drawn({ heroes, gear } as Setup, c)).toEqual({ body: [start, end], ...parts, shell: end - start + parts.helm + parts.chest });
      for (const slot of GEAR_SLOTS) if (parts[slot]) {
        const m = wardrobe.slots[slot].model!;
        expect(m.index.length / 3).toBe(own.pieces[view.shown[slot]]!.triangles);
        expect(bitmaps(m).some((p) => p.closed), 'a picture that he wears is closed').toBe(false);
      }
    }
    // Every fourth view ends while files are still on their way.
    if (game % 4 !== 3) {
      for (let k = 0; k < 60 && (waiting.length || k < 4); k++) {
        while (waiting.length) waiting.pop()!();
        await settle();
        now += 16;
        frame();
      }
      const { classId } = w.hero;
      const hero = GEAR_HEROES[classId]!;
      const shape = (slot: GearSlotId): string => {
        const found = shapeOf(hero, slot, bases[slot]);
        return gear[classId]!.pieces[found] ? found : DEFAULT_SHAPE[hero][slot];
      };
      if (!lossy) expect(view.shown).toEqual({ helm: shape('helm'), chest: shape('chest') });
      const held = new Set(GEAR_SLOTS.flatMap((slot) => (wardrobe.slots[slot].model ? bitmaps(wardrobe.slots[slot].model) : [])));
      expect(made.filter((p) => p.closed !== (held.has(p) ? 0 : 1))).toEqual([]);
    }
    view.dispose();
    while (waiting.length) {
      waiting.pop()!();
      await settle();
    }
    expect(made.filter((p) => p.closed !== 1)).toEqual([]);
  }
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------------------------------------------------- shell */

describe('the shell', () => {
  it('draws the parts of the body in the order of their vertices, whatever the cuts have made of them', () => {
    const body = buildStandIn(HERO_ASSET[0]!);
    const { index } = body.meshes[0]!.geometry;
    const own = [...index!.array];
    const triangles = own.length / 3;
    // Three runs, of which the file has the last one first.
    const [a, b] = [Math.floor(triangles / 3), Math.floor(triangles / 2)];
    const runs = [[0, a], [a, b], [b, triangles]] as const;
    const first = runs.map(([from, to]) => Math.min(...own.slice(from * 3, to * 3)));
    expect(first).toEqual([...first].sort((x, y) => x - y));
    const cut = [runs[2], runs[0], runs[1]];
    (index!.array as Uint16Array).set(cut.flatMap(([from, to]) => own.slice(from * 3, to * 3)));
    const slots = { helm: new GearSlot('helm'), chest: new GearSlot('chest') };
    const shell = new HeroShell(body.meshes, slots, cut.map(([from, to], i) => [`part ${i}`, to - from]));
    const list = (): number[] => [...shell.geometry.index!.array.subarray(0, shell.geometry.drawRange.count)];
    expect(list()).toEqual(own);
    // A cut in the middle of a part leaves out its end and nothing else.
    shell.write(triangles - b, triangles - 2, { helm: null, chest: null });
    expect(list()).toEqual(own.slice(0, (b - 2) * 3));
    shell.dispose();
  });

  it('knows for every vertex whose picture it shows', () => {
    const body = buildStandIn(HERO_ASSET[0]!);
    const slots = { helm: new GearSlot('helm'), chest: new GearSlot('chest') };
    const shell = new HeroShell(body.meshes, slots);
    const { count } = body.meshes[0]!.geometry.getAttribute('position');
    expect(shell.surfaces).toEqual([
      { from: 0, surface: body.meshes[0]!.material }, { from: count, surface: slots.helm.surface }, { from: count + GEAR_ROOM.helm.vertices, surface: slots.chest.surface },
    ]);
    const helm = model('helm', 5, 7);
    helm.uv.fill(0.25);
    shell.write(0, 1, { helm: { model: helm, triangles: 5 }, chest: null });
    expect(shell.geometry.getAttribute('uv').getX(count)).toBe(0.25);
    shell.dispose();
  });
});

/* ------------------------------------------------------------------------------------------------------------- files */

describe('the files', () => {
  /** Serves public/assets, with some files changed or missing. Pictures are only their size. */
  function serve(change: Record<string, string | null> = {}): void {
    const real = globalThis.fetch;
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('fetch', async (url: string | Request) => {
      const path = typeof url === 'string' ? url : url.url;
      if (path.startsWith('blob:')) return real(url);
      const name = path.replace('/assets/', '');
      const c = change[name];
      if (c === null || (c === undefined && !existsSync(join(ASSETS, name)))) return new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
      return new Response(c ?? readFileSync(join(ASSETS, name)));
    });
    vi.stubGlobal('createImageBitmap', async (b: Blob) => {
      const v = new DataView(await b.arrayBuffer());
      // WebP as Blender writes it: "VP8 " has the size at 26, "VP8X" at 24, "VP8L" at 21.
      const kind = String.fromCharCode(...new Uint8Array(v.buffer, 12, 4));
      const width = kind === 'VP8X' ? (v.getUint32(24, true) & 0xffffff) + 1 : kind === 'VP8L' ? (v.getUint16(21, true) & 0x3fff) + 1 : v.getUint16(26, true) & 0x3fff;
      return image(width);
    });
  }
  let warned: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warned = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(GEAR_HEROES.map((_, i) => i))('of hero %i fit into the slots and onto his bones', async (classId) => {
    serve();
    const hero = GEAR_HEROES[classId]!;
    const heroes = await Promise.all(HERO_ASSET.map((id) => loadCharacter(id)));
    const gear = (await loadGearFile(hero, heroes[classId]!))!;
    expect(warned).not.toHaveBeenCalled();
    const arrived = vi.fn();
    const files = GEAR_HEROES.map((_, i) => (i === classId ? gear : null));
    const wardrobe = Wardrobe.of({ enemies: [], heroes, weapons: new Map(), gear: files, dispose() {} }, arrived);
    let tried = 0;
    for (const [shape, piece] of Object.entries(gear.pieces)) {
      // What the artists have not made yet has nothing to be tried.
      if (!piece.triangles || !existsSync(join(ASSETS, `gear/${hero}/${shape}.glb`))) continue;
      tried++;
      expect(wardrobe.look(classId, piece.slot, shape)).toBeNull();
      await wardrobe.ready();
      const look = wardrobe.look(classId, piece.slot, shape)!;
      expect(look, `${shape}: ${warned.mock.calls.join(' ')}`).toMatchObject({ shape, piece });
      const { index, joints, weights, uv } = look.model!;
      expect(index.length).toBe(piece.triangles * 3);
      expect(Math.max(...joints)).toBeLessThan(heroes[classId]!.meshes[0]!.skeleton.bones.length);
      expect(weights[0]! + weights[1]! + weights[2]! + weights[3]!).toBeCloseTo(1, 2);
      expect(Math.max(...uv)).toBeLessThanOrEqual(1);
      wardrobe.fill(piece.slot, look.model!);
    }
    expect(tried).toBeGreaterThan(0);
    expect(arrived).toHaveBeenCalledTimes(tried);
    wardrobe.dispose();
  }, 20_000);

  it('leave the hero in his own clothes when gear.json is missing or broken, with one line in the console', async () => {
    const id = 'penitent';
    serve();
    const body = await loadCharacter(id);
    for (const bad of [null, '{"version":1', '{"version":1,"hero":"penitent","triangles":3,"parts":[["a",3]],"cuts":{},"pieces":{}}']) {
      warned.mockClear();
      serve({ [`gear/${id}/gear.json`]: bad });
      expect(await loadGearFile(id, body)).toBeNull();
      expect(warned).toHaveBeenCalledTimes(1);
    }
    // A stand-in has another body, and that is no news.
    warned.mockClear();
    expect(await loadGearFile(id, buildStandIn(id))).toBeNull();
    expect(warned).not.toHaveBeenCalled();
  });
});
