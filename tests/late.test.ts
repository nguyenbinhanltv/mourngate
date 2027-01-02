import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENEMY_ASSET, EnemyType } from '@/game/core/ids';
import { GREAT_ORDER, LIMBS } from '@/game/render/ahead';
import { buildStandIn, HERO_ASSET, loadCharacter, loadWeapon, WEAPON_BASES, type ActorAssets, type CharacterAsset, type WeaponAsset } from '@/game/render/character-loader';
import { Crowd } from '@/game/render/crowd';
import { HeroView } from '@/game/render/hero-view';
import { fits, inSlices, LATE_FOES, LateModels, onlyMesh, shellCharacter, shellWeapon } from '@/game/render/late';

const ASSETS = join(import.meta.dirname, '../public/assets');
/** Serves public/assets. Pictures are only their size: node cannot decode them. */
beforeEach(() => {
  const real = globalThis.fetch;
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('fetch', async (url: string | Request) => {
    const path = typeof url === 'string' ? url : url.url;
    return path.startsWith('blob:') ? real(url) : new Response(readFileSync(join(ASSETS, path.replace('/assets/', ''))));
  });
  vi.stubGlobal('createImageBitmap', async (b: Blob) => ({ width: b.size, height: b.size, close() {} }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const FOES = Object.keys(LATE_FOES) as (keyof typeof LATE_FOES)[];

describe('a shell', () => {
  it.each(FOES)('has the shaders of the file: %s', async (id) => {
    const [shell, real] = [shellCharacter(id), await loadCharacter(id)];
    expect(real.standIn).toBe(false);
    expect(real.meshes).toHaveLength(1);
    expect(fits(shell.meshes[0]!, real.meshes[0]!)).toBe(true);
    expect(shell.height).toBe(real.height);
  });

  it.each(WEAPON_BASES)('has the shaders of the file: %s', async (base) => {
    expect(fits(onlyMesh(shellWeapon(base).root)!, onlyMesh((await loadWeapon(base)).root)!)).toBe(true);
  });

  it('does not fit a model whose shaders would be others', () => {
    const [a, b] = [shellCharacter('cantor').meshes[0]!, shellCharacter('wright').meshes[0]!];
    expect(fits(a, a)).toBe(true);
    expect(fits(a, b)).toBe(false);
    expect(fits(a, onlyMesh(shellWeapon('greatsword').root)!)).toBe(false);
  });
});

const now = async (): Promise<void> => {};

describe('the crowd', () => {
  const crowd = (): { crowd: Crowd; assets: CharacterAsset[]; parent: Group } => {
    const assets = ENEMY_ASSET.map((id) => (id in LATE_FOES ? shellCharacter(id as 'cantor') : buildStandIn(id)));
    const parent = new Group();
    return { crowd: new Crowd(parent, new Group(), assets), assets, parent };
  };
  const draws = (g: Group, name: string): Mesh<BufferGeometry>[] => g.children.filter((o) => o.name.startsWith(`crowd ${name}`)) as Mesh<BufferGeometry>[];

  it('draws the great enemies before everybody else, so that what they hide can be drawn on them alone', () => {
    const { parent } = crowd();
    const first = parent.children.filter((o) => o.renderOrder !== 0);
    expect(new Set(first.map((o) => o.renderOrder))).toEqual(new Set([GREAT_ORDER]));
    // The body and the one that dissolves.
    const great = [EnemyType.Boss, EnemyType.Wright];
    expect(Object.keys(LIMBS).map(Number)).toEqual(great);
    expect(first).toHaveLength(2 * great.length);
    for (const type of great) expect(draws(parent, ENEMY_ASSET[type]!).every((m) => first.includes(m)), ENEMY_ASSET[type]).toBe(true);
    expect(parent.children.length).toBeGreaterThan(first.length);
  });

  it.each(FOES)('takes a model in without a new mesh, material or picture: %s', async (id) => {
    const s = crowd();
    const type = ENEMY_ASSET.indexOf(id);
    const before = draws(s.parent, id);
    const { map } = s.assets[type]!.meshes[0]!.material as MeshStandardMaterial;
    const kept = before.map((m) => [m.uuid, (m.material as MeshStandardMaterial).uuid, m.geometry.uuid]);
    expect(before.map((m) => m.geometry.getAttribute('position').count)).toEqual([3, 3]);
    const real = await loadCharacter(id);
    await s.crowd.receive(type, real, now);
    const after = draws(s.parent, id);
    expect(after.map((m) => [m.uuid, (m.material as MeshStandardMaterial).uuid, m.geometry.uuid])).toEqual(kept);
    for (const m of after) {
      expect(m.geometry.getAttribute('position')).toBe(real.meshes[0]!.geometry.getAttribute('position'));
      expect(m.geometry.getAttribute('skinIndex').array).toBeInstanceOf(Uint32Array);
      expect(m.geometry.getAttribute('skinIndex')).toBe(after[0]!.geometry.getAttribute('skinIndex'));
      // The great enemies are large files, the puppet is a small one.
      expect(m.geometry.index!.count).toBeGreaterThan(id === 'puppet' ? 6000 : 100_000);
      expect(m.geometry.getAttribute('iPose')).toBeDefined();
    }
    expect((s.assets[type]!.meshes[0]!.material as MeshStandardMaterial).map).toBe(map);
    expect((map!.image as { width: number }).width).toBeGreaterThan(1);
    expect(s.assets[type]!.shell).toBe(false);
    s.crowd.dispose();
  });

  it('gives a model that does not fit its own materials', async () => {
    const s = crowd();
    const real = buildStandIn('wright');
    await s.crowd.receive(5, real, now);
    expect(s.assets[5]).toBe(real);
    expect(draws(s.parent, 'wright')).toHaveLength(0);
    // Two draws per mesh: solid and dissolving.
    expect(s.parent.children).toHaveLength(ENEMY_ASSET.length * 2);
    s.crowd.dispose();
    expect(s.parent.children).toHaveLength(0);
  });
});

describe('the hand of the hero', () => {
  const setup = (): { view: HeroView; weapons: ActorAssets['weapons'] } => {
    const weapons = new Map<string, WeaponAsset>([['greatsword', shellWeapon('greatsword')], ['staff_rime', shellWeapon('staff_rime')], ['mace_nail', shellWeapon('mace_nail')]]);
    for (const base of ['greatsword', 'staff_rime']) weapons.get(base)!.shell = undefined;
    return { view: new HeroView(new Group(), new Group(), { enemies: [], heroes: HERO_ASSET.map(buildStandIn), weapons, gear: [null, null], dispose() {} }), weapons };
  };
  const held = ({ weapons }: ReturnType<typeof setup>): string[] => [...weapons.values()].filter((w) => w.root.visible).map((w) => w.base);
  const dress = (view: HeroView): void => (view as unknown as { dress(c: number): void }).dress(0);

  it('keeps the weapon it has until the new one is there', async () => {
    const s = setup();
    s.view.setEquipment('mace_nail', null, null);
    dress(s.view);
    expect(held(s)).toEqual(['greatsword']);
    const [shell, real] = [s.weapons.get('mace_nail')!, await loadWeapon('mace_nail')];
    await s.view.receive(real, now);
    dress(s.view);
    expect(held(s)).toEqual(['mace_nail']);
    expect(s.weapons.get('mace_nail')).toBe(shell);
    expect(shell).toMatchObject({ bladeFrom: real.bladeFrom, bladeTo: real.bladeTo, shell: false });
    expect(onlyMesh(shell.root)!.geometry.getAttribute('position').count).toBeGreaterThan(1000);
    s.view.dispose();
  });

  it('takes a stand-in too', async () => {
    const s = setup();
    const root = new Group().add(new Mesh(new BufferGeometry(), new MeshStandardMaterial()));
    s.view.setEquipment('mace_nail', null, null);
    await s.view.receive({ base: 'mace_nail', root, bladeFrom: 0.1, bladeTo: 0.9 }, now);
    dress(s.view);
    expect(s.weapons.get('mace_nail')!.root).toBe(root);
    expect(held(s)).toEqual(['mace_nail']);
    s.view.dispose();
  });
});

describe('the queue of late models', () => {
  afterEach(() => void vi.useRealTimers());

  it('fetches one after the other, and whoever needs one waits for the same request', async () => {
    const log: string[] = [];
    const open = new Map<string, () => void>();
    const q = new LateModels(['a', 'b'], async (name) => {
      log.push(name);
      await new Promise<void>((done) => open.set(name, done));
    });
    const all = q.prefetch();
    const a = q.need('a');
    expect([log, q.lacks('a')]).toEqual([['a'], true]);
    open.get('a')!();
    await a;
    expect(q.lacks('a')).toBe(false);
    await vi.waitFor(() => expect(log).toEqual(['a', 'b']));
    open.get('b')!();
    await all;
    expect([q.lacks('b'), log]).toEqual([false, ['a', 'b']]);
    await q.need('b');
    expect(log).toHaveLength(2);
  });

  it('says so when a file is lost, only to those who need it, and tries again', async () => {
    let fail = true;
    const put = vi.fn(async (name: string) => { if (fail && name === 'a') throw new Error('lost'); });
    const q = new LateModels(['a', 'b'], put);
    await q.prefetch();
    expect([q.lacks('a'), q.lacks('b')]).toEqual([true, false]);
    await expect(q.need('a')).rejects.toThrow('lost');
    fail = false;
    await q.prefetch();
    expect(q.lacks('a')).toBe(false);
  });

  it('goes on past a file that hangs', async () => {
    vi.useFakeTimers();
    const q = new LateModels(['a', 'b'], (name) => (name === 'a' ? new Promise(() => {}) : Promise.resolve()));
    const all = q.prefetch();
    await vi.advanceTimersByTimeAsync(20_000);
    await all;
    expect([q.lacks('a'), q.lacks('b')]).toEqual([true, false]);
  });

  it('spreads work in small steps over frames', async () => {
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    const pause = vi.fn(async () => {});
    const work = (function* () { for (let i = 0; i < 10; i++) { t += 1; yield; } return 'done'; })();
    expect(await inSlices(work, pause)).toBe('done');
    expect(pause.mock.calls.length).toBeGreaterThanOrEqual(3);
    vi.restoreAllMocks();
  });
});
