import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENEMY_ASSET, EnemyType } from '@/game/core/ids';
import { GREAT_ORDER, LIMBS } from '@/game/render/ahead';
import { CAMERA, IsoCamera } from '@/game/render/camera';
import { createActors } from '@/game/render/actors';
import { buildStandIn, DEFAULT_WEAPON, HERO_ASSET, loadActorAssets, loadCharacter, loadWeapon, WEAPON_BASES, type ActorAssets, type CharacterAsset, type WeaponAsset } from '@/game/render/character-loader';
import { Crowd } from '@/game/render/crowd';
import { HeroView } from '@/game/render/hero-view';
import { fits, inSlices, isLateFoe, LATE_FOES, LateModels, onlyMesh, shellCharacter, shellWeapon } from '@/game/render/late';
import { createWorld } from '@/game/sim/create';
import { spawnEnemy } from '@/game/sim/enemies';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createStats } from '@/game/systems/stats';
import { castOf, Views } from '@/game/views';
import { UNMADE } from '../scripts/asset-manifest';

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
/** Those who have a model. */
const MADE = FOES.filter((id) => !UNMADE.includes(id));

describe('a shell', () => {
  it('is there for everybody but the husks, and has a file, unless the list of the unmade says so', () => {
    expect(new Set<string>([...FOES, 'husk'])).toEqual(new Set(ENEMY_ASSET));
    for (const id of FOES) expect(existsSync(join(ASSETS, `characters/${id}/${id}.glb`)), id).toBe(!UNMADE.includes(id));
  });

  it.each(MADE)('has the shaders of the file: %s', async (id) => {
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
    const assets = ENEMY_ASSET.map((id) => (isLateFoe(id) ? shellCharacter(id) : buildStandIn(id)));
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

  it.each(MADE)('takes a model in without a new mesh, material or picture: %s', async (id) => {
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
      // The puppet and the Taperling are small files.
      expect(m.geometry.index!.count).toBeGreaterThan(id === 'puppet' ? 6000 : id === 'taperling' ? 12_000 : 20_000);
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

describe('the first load', () => {
  it('has the heroes, what they carry and the husks, and asks for nobody else', async () => {
    const ask = vi.spyOn(globalThis, 'fetch');
    const assets = await loadActorAssets(undefined, []);
    const models = ask.mock.calls.map(([url]) => /([^/]+)\.glb$/.exec(String(url))?.[1]).filter(Boolean);
    expect(new Set(models)).toEqual(new Set([...HERO_ASSET, ...DEFAULT_WEAPON.map((w) => `weapon-${w}`), 'husk']));
    expect(assets.enemies.filter((a) => !a.shell).map((a) => a.id)).toEqual(['husk']);
  });

  it('brings the others in the order in which the road of the campaign leads to them', () => {
    const { spawns, heroSpawn } = buildMourngate();
    const near = [...spawns].sort((a, b) => Math.hypot(a.x - heroSpawn.x, a.z - heroSpawn.z) - Math.hypot(b.x - heroSpawn.x, b.z - heroSpawn.z));
    const met = [...new Set(near.flatMap((g) => g.members.map((m) => ENEMY_ASSET[m.type]!)))];
    expect(met[0]).toBe('husk');
    expect(FOES.slice(0, met.length - 1)).toEqual(met.slice(1));
  });

  it('asks for them in this order, and for one that is needed at once', async () => {
    const assets = { enemies: ENEMY_ASSET.map((id) => (isLateFoe(id) ? shellCharacter(id) : buildStandIn(id))), heroes: HERO_ASSET.map(buildStandIn), weapons: new Map(WEAPON_BASES.map((b) => [b, shellWeapon(b)])), gear: [null, null], dispose() {} };
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('.glb')) asked.push(/([^/]+)\.glb$/.exec(url)![1]!);
      return new Promise(() => {});
    });
    const actors = createActors({ layers: { ground: new Group(), props: new Group(), actors: new Group(), fx: new Group() }, cam: { camera: new Mesh() } } as never, assets as never);
    void actors.prefetch();
    expect([asked, actors.lacks(EnemyType.Husk), actors.lacks(EnemyType.Votary)]).toEqual([['votary'], false, true]);
    void actors.ready([EnemyType.Husk, EnemyType.Votary, EnemyType.Hauler]);
    expect(asked).toEqual(['votary', 'hauler']);
    actors.dispose();
  });
});

describe('who has no model yet', () => {
  const setup = (lacking: readonly number[], width = 1280, height = 720): { views: Views; w: ReturnType<typeof createWorld>; cam: IsoCamera } => {
    const make = Views as unknown as new (...parts: unknown[]) => Views;
    const w = createWorld(buildArena('crypt'), createStats(), 1);
    const cam = new IsoCamera();
    cam.setSize(width, height);
    cam.snap(w.hero.x, w.hero.z);
    return { views: new make({ cam }, null, null, { lacks: (type: number) => lacking.includes(type) }), w, cam };
  };
  const put = (w: ReturnType<typeof createWorld>, type: number, away: number): number => {
    const i = spawnEnemy(w, type, 0, 0, 0, 0, -1, false);
    w.enemies.x[i] = w.hero.x + away;
    w.enemies.z[i] = w.hero.z;
    return i;
  };

  it('holds the game only when he is about to come into the picture', () => {
    const { views, w } = setup([EnemyType.Votary]);
    put(w, EnemyType.Husk, 2);
    expect(views.lacksFoe(w)).toBe(false);
    const i = put(w, EnemyType.Votary, 23);
    expect(views.lacksFoe(w)).toBe(false);
    w.enemies.x[i] = w.hero.x + 10;
    expect(views.lacksFoe(w)).toBe(true);
    // Then it waits for everybody who stands around, so that it does not stop twice.
    expect(views.foes(w)).toEqual([EnemyType.Husk, EnemyType.Votary]);
  });

  // The rules of the fight take a smaller picture for granted than these windows show (sim/sight.ts).
  it.each([['of a laptop', 1440, 900, 0], ['of an old screen', 1024, 768, 0], ['as wide as two', 2560, 1080, 0], ['of a player who steps back', 1280, 720, 6]])('is never a gap in the window %s', (_, width, height, back) => {
    const { views, w, cam } = setup([EnemyType.Votary], width, height);
    for (let k = 0; k < back; k++) cam.zoomBy(1);
    cam.setFraming(CAMERA.framing.elite);
    cam.snap(w.hero.x, w.hero.z);
    const i = put(w, EnemyType.Votary, 0);
    const at = { x: 0, y: 0, visible: false };
    const gaps: string[] = [];
    for (let x = -32; x <= 32; x++) for (let z = -32; z <= 32; z++) {
      w.enemies.x[i] = w.hero.x + x;
      w.enemies.z[i] = w.hero.z + z;
      const seen = [0, 1, 2].some((y) => {
        cam.worldToScreen(w.enemies.x[i]!, y, w.enemies.z[i]!, at);
        return at.x > 0 && at.x < width && at.y > 0 && at.y < height;
      });
      if (seen && !views.lacksFoe(w)) gaps.push(`${x} ${z}`);
    }
    expect(gaps).toEqual([]);
  });

  it('holds it for a great enemy wherever he rises', () => {
    const { views, w } = setup([EnemyType.Wright]);
    w.boss = put(w, EnemyType.Wright, 30);
    expect(views.lacksFoe(w)).toBe(true);
  });

  it('is loaded before every run but the one behind the title', () => {
    const cast = (kind: Parameters<typeof castOf>[0]): readonly number[] => castOf(kind, {});
    expect(cast('campaign')).toEqual([]);
    for (const kind of ['dungeon', 'waves', 'bossrush'] as const) for (const type of [EnemyType.Votary, EnemyType.Oathbound, EnemyType.Hauler]) expect(cast(kind), kind).toContain(type);
    expect(cast('bossrush')).toEqual(expect.arrayContaining([EnemyType.Boss, EnemyType.Wright]));
  });

  it('waits for the two of wax where wax lies, and nowhere else', () => {
    const waxen = [EnemyType.Taperling, EnemyType.Clot];
    expect(castOf('dungeon', { wax: [[0, 0, 4, 4]] })).toEqual(expect.arrayContaining(waxen));
    for (const kind of ['campaign', 'dungeon', 'waves', 'bossrush', 'yard'] as const) for (const type of waxen) expect(castOf(kind, {}), kind).not.toContain(type);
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
