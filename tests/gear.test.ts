import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bodyRange, DEFAULT_SHAPE, GEAR_BASES, GEAR_HEROES, pieceTriangles, validateGear, type GearFile } from '@/contracts/gear';
import { HERO_ASSET } from '@/game/render/character-loader';
import { BASES } from '@/game/systems/item-gen';
import { EquipSlot } from '@/game/systems/items';
import { ASSETS_DIR, checkGear, checkGearFile, countTriangles, readAccessor, readGlb, viewBytes, type Glb } from '../scripts/asset-manifest';
import { allPoses, check, checkOrder, Figure, HOLE, INSIDE, inspect, OVER, Raster, THROUGH, UNDER, type Layer, type SkinMesh } from '../scripts/gear-check';

/** A body of 100 triangles in four parts, cut before the second, third and fourth. */
const good = (): GearFile => ({
  version: 1, hero: 'penitent', triangles: 100,
  parts: [['helm', 10], ['legs', 40], ['plates', 20], ['cloak', 30]],
  cuts: { helm: 10, arms: 50, chest: 70 },
  pieces: {
    coif: { slot: 'helm', cut: 'helm', triangles: 30, tail: { triangles: 12, with: ['hauberk'] } },
    hauberk: { slot: 'chest', cut: 'chest', triangles: 60 },
    robe_mourner: { slot: 'chest', cut: 'arms', triangles: 90 },
  },
});

describe('gear.json', () => {
  it('names the heroes and the item bases of the game', () => {
    const bases = (slot: number): string[] => BASES.filter((b) => b.slot === slot).map((b) => b.id).sort();
    expect([...GEAR_BASES.helm].sort()).toEqual(bases(EquipSlot.Helm));
    expect([...GEAR_BASES.chest].sort()).toEqual(bases(EquipSlot.Armor));
    expect(GEAR_HEROES).toEqual(HERO_ASSET);
    for (const h of GEAR_HEROES) for (const s of ['helm', 'chest'] as const) expect(GEAR_BASES[s]).toContain(DEFAULT_SHAPE[h][s]);
  });

  it('accepts a good file, one without pieces and a piece that is only a cut', () => {
    expect(validateGear(good(), 100)).toEqual([]);
    expect(validateGear({ ...good(), pieces: {} })).toEqual([]);
    expect(validateGear({ ...good(), hero: 'rimebinder', pieces: { coif: { slot: 'helm', cut: 'helm', triangles: 0 } } })).toEqual([]);
  });

  const broken: [string, (g: GearFile) => unknown, string][] = [
    ['no object', () => [], 'not an object'],
    ['another version', (g) => ({ ...g, version: 2 }), 'version: expected 1, got 2'],
    ['an unknown hero', (g) => ({ ...g, hero: 'monk' }), 'hero: unknown "monk"'],
    ['another body', (g) => ({ ...g, triangles: 99, parts: [['helm', 10], ['legs', 40], ['plates', 20], ['cloak', 29]] }), 'triangles: says 99, the body has 100'],
    ['parts that do not add up', (g) => ({ ...g, parts: [...g.parts, ['bells', 5]] }), 'parts: add up to 105, not to 100'],
    ['a part that is there twice', (g) => ({ ...g, parts: [['helm', 10], ['legs', 40], ['legs', 20], ['cloak', 30]] }), '"legs" is there twice'],
    ['a part without a size', (g) => ({ ...g, parts: [['helm', 10], ['legs']] }), 'parts[1]: must be [name, triangles above 0]'],
    ['no parts', (g) => ({ ...g, parts: undefined }), 'parts: missing'],
    ['no cuts', (g) => ({ ...g, cuts: null }), 'cuts: missing'],
    ['cuts that fall', (g) => ({ ...g, cuts: { helm: 10, chest: 70, arms: 50 } }), 'cuts.arms: 50 does not come after 70'],
    ['a cut through a part', (g) => ({ ...g, cuts: { ...g.cuts, chest: 71 } }), 'cuts.chest: no part begins at 71'],
    ['a cut behind the body', (g) => ({ ...g, cuts: { ...g.cuts, chest: 100 } }), 'cuts.chest: must lie inside the body'],
    ['no pieces', (g) => ({ ...g, pieces: 3 }), 'pieces: missing'],
    ['an unknown base', (g) => ({ ...g, pieces: { crown_gold: g.pieces.coif } }), 'pieces.crown_gold: unknown base'],
    ['a piece that is nothing', (g) => ({ ...g, pieces: { coif: null } }), 'pieces.coif: not an object'],
    ['a piece for the look of the body', (g) => ({ ...g, pieces: { greathelm: { slot: 'helm', cut: 'helm', triangles: 5 } } }), 'pieces.greathelm: is the look of the body itself'],
    ['the wrong slot', (g) => ({ ...g, pieces: { coif: { ...g.pieces.coif, slot: 'chest' } } }), 'pieces.coif.slot: expected "helm", got "chest"'],
    ['a cut that is not there', (g) => ({ ...g, pieces: { coif: { ...g.pieces.coif, cut: 'neck' } } }), 'pieces.coif.cut: there is no cut "neck"'],
    ['half a triangle', (g) => ({ ...g, pieces: { hauberk: { ...g.pieces.hauberk, triangles: 0.5 } } }), 'pieces.hauberk.triangles: must be a whole number'],
    ['a tail larger than its piece', (g) => ({ ...g, pieces: { coif: { ...g.pieces.coif, tail: { triangles: 31, with: ['hauberk'] } } } }), 'pieces.coif.tail: larger than its piece'],
    ['a tail of nothing', (g) => ({ ...g, pieces: { coif: { ...g.pieces.coif, tail: 7 } } }), 'pieces.coif.tail.triangles: must be a whole number above 0'],
    ['a tail beside a helm', (g) => ({ ...g, pieces: { coif: { ...g.pieces.coif, tail: { triangles: 1, with: ['sallet'] } } } }), 'pieces.coif.tail.with: must name bases of the other slot'],
    ['cuts that leave nothing', (g) => ({ ...g, pieces: { coif: { slot: 'helm', cut: 'chest', triangles: 1 }, robe_mourner: g.pieces.robe_mourner } }), 'a helm begins the body at 70, a chest ends it at 50'],
  ];
  it.each(broken)('refuses %s', (_, breakIt, problem) => {
    expect(validateGear(breakIt(good()), 100).join('\n')).toContain(problem);
  });

  it('gives one unbroken range of the body for every combination, and the tail only where it belongs', () => {
    const g = good();
    expect(bodyRange(g, null, null)).toEqual({ start: 0, end: 100 });
    expect(bodyRange(g, 'greathelm', 'plate_penitent')).toEqual({ start: 0, end: 100 });
    expect(bodyRange(g, 'coif', null)).toEqual({ start: 10, end: 100 });
    expect(bodyRange(g, null, 'robe_mourner')).toEqual({ start: 0, end: 50 });
    expect(bodyRange(g, 'coif', 'hauberk')).toEqual({ start: 10, end: 70 });
    expect(pieceTriangles(g.pieces.coif!, 'hauberk')).toBe(30);
    expect(pieceTriangles(g.pieces.coif!, 'robe_mourner')).toBe(18);
    expect(pieceTriangles(g.pieces.coif!, null)).toBe(18);
    expect(pieceTriangles(g.pieces.hauberk!, 'coif')).toBe(60);
  });

  it.each(GEAR_HEROES)('fits the body of the %s that ships', (hero) => {
    const glb = readGlb(readFileSync(join(ASSETS_DIR, `characters/${hero}/${hero}.glb`)));
    const gear = JSON.parse(readFileSync(join(ASSETS_DIR, `gear/${hero}/gear.json`), 'utf8')) as GearFile;
    expect(validateGear(gear, countTriangles(glb.json))).toEqual([]);
    const index = readAccessor(glb, glb.json.meshes![0]!.primitives[0]!.indices!);
    expect(() => checkOrder(index, gear.parts)).not.toThrow();
    expect(() => checkOrder(index, [...gear.parts].reverse())).toThrow('do not lie in the order of gear.json');
  });
});

/* ------------------------------------------------------------------------------------------------ scripts/gear-check */

const BONES = ['root', 'arm'];
/** Bone matrices as rows: `arm` is moved to the side, `root` stays. */
const rows = (side = 0): Float64Array => Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, side, 0, 1, 0, 0, 0, 0, 1, 0]);
/** An upright sheet that faces the camera, `w` x `h` metres around (x, y), in cells of `cell` metres. Vertices with x > 0 hang on the arm. */
function sheet(o: { x?: number; y?: number; z?: number; w: number; h: number; cell?: number; behind?: boolean; onArm?: boolean }): SkinMesh {
  const { x = 0, y = 1, z = 0, w, h, cell = Infinity, behind = false, onArm = false } = o;
  const nx = Math.max(1, Math.round(w / cell));
  const ny = Math.max(1, Math.round(h / cell));
  const position: number[] = [];
  const joints: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const at = x + (i / nx - 0.5) * w;
    position.push(at, y + (j / ny - 0.5) * h, z);
    joints.push(onArm && at > 1e-6 ? 1 : 0, 0, 0, 0);
    if (i === nx || j === ny) continue;
    const a = j * (nx + 1) + i;
    const quad = [a, a + 1, a + nx + 2, a, a + nx + 2, a + nx + 1];
    index.push(...(behind ? quad.reverse() : quad));
  }
  const n = position.length / 3;
  return { position, joints, index, uv: new Array<number>(n * 2).fill(0), weights: Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), bones: BONES, picture: { width: 1, height: 1, rgb: new Uint8Array(3) } };
}
const layer = (name: string, height: number, mesh: SkinMesh, piece?: string): Layer => ({ mesh, from: 0, to: mesh.index.length / 3, parts: [{ name, triangles: mesh.index.length / 3, layer: height }], ...(piece ? { piece } : {}) });
/** Counts one view from the front. */
function look(...layers: Layer[]): { holes: number; through: number; marked: number[]; area: number } {
  const fig = new Figure(layers, BONES);
  fig.skin(rows());
  const r = new Raster(320, 340, 1, 0.65);
  r.draw(fig.posed, fig.index, 0);
  const marks = new Uint8Array(320 * 340);
  const n = inspect(r, fig.label, fig.layers, marks, new Uint32Array(layers.length), new Uint32Array(layers.length));
  const count = (what: number): number => marks.filter((m) => m === what).length;
  return { ...n, marked: [count(HOLE), count(THROUGH)], area: r.frontTri.filter((t) => t >= 0).length };
}

describe('the file of a piece', () => {
  const file = (path: string): Glb => readGlb(readFileSync(join(ASSETS_DIR, path)));
  const body = file('characters/penitent/penitent.glb');
  const list = JSON.parse(readFileSync(join(ASSETS_DIR, 'gear/penitent/gear.json'), 'utf8')) as GearFile;
  const coif = file('gear/penitent/coif.glb');
  /** A copy that a test may break. */
  const copy = (g: Glb): Glb => ({ json: structuredClone(g.json), bin: Uint8Array.from(g.bin) });
  const problems = (change: (g: Glb) => void, piece = list.pieces.coif!): string => {
    const g = copy(coif);
    change(g);
    return checkGear('penitent', piece, g, body).problems.join('\n');
  };

  it('fits the game as it comes from Blender', () => {
    for (const [base, piece] of Object.entries(list.pieces)) expect(checkGear('penitent', piece, file(`gear/penitent/${base}.glb`), body), base).toEqual({ problems: [], warnings: [] });
    expect(checkGearFile(list, body).problems).toEqual([]);
  });

  it.each<[string, (g: Glb) => void, string]>([
    ['a second mesh', (g) => void g.json.nodes!.push({ name: 'more', mesh: 0, skin: 0 }), 'must be one skinned mesh'],
    ['a second material', (g) => void g.json.materials!.push({}), 'has 2 materials'],
    ['clips', (g) => void (g.json.animations = [{ name: 'idle', channels: [], samplers: [] }]), 'has clips'],
    ['sockets', (g) => void g.json.nodes!.push({ name: 'Socket_Head' }), 'has sockets: Socket_Head'],
    ['a bone of its own', (g) => void (g.json.nodes![g.json.skins![0]!.joints[3]!]!.name = 'tail'), 'has another skeleton than the penitent: +tail -'],
    ['another rest pose', (g) => { const s = g.json.skins![0]!; new DataView(viewBytes(g, g.json.accessors![s.inverseBindMatrices!]!.bufferView!).buffer).setFloat32(g.bin.byteOffset + (g.json.bufferViews![g.json.accessors![s.inverseBindMatrices!]!.bufferView!]!.byteOffset ?? 0) + 48, 3, true); }, 'was bound in another pose'],
    ['vertex colours', (g) => void (g.json.meshes![0]!.primitives[0]!.attributes.COLOR_0 = 0), 'has the attributes COLOR_0'],
    ['a factor on its metal', (g) => void (g.json.materials![0]!.pbrMetallicRoughness!.metallicFactor = 0.5), 'the game takes only the pictures'],
    ['a second side', (g) => void (g.json.materials![0]!.doubleSided = true), 'the game takes only the pictures'],
    ['the relief of the other hero', (g) => void (g.json.materials![0]!.normalTexture!.scale = 0.8), 'normal scale 0.80, his body has 0.70'],
    ['no normal map', (g) => void delete g.json.materials![0]!.normalTexture, 'its normal map is missing'],
    ['an emissive map of the wrong size', (g) => void (g.json.materials![0]!.emissiveTexture = { index: 0 }), 'its emissive map is 512 x 512, expected 256 x 256'],
  ])('is refused with %s', (_, change, problem) => {
    expect(problems(change)).toContain(problem);
  });

  it('is refused when gear.json tells of another one, or when it does not fit into the slot or a collar', () => {
    expect(problems(() => {}, { ...list.pieces.coif!, triangles: 9 })).toContain('has 3410 triangles, gear.json says 9');
    // The pictures of a helm are half as wide as those of a chest.
    expect(problems(() => {}, { ...list.pieces.coif!, slot: 'chest' })).toContain('its colour map is 512 x 512, expected 1024 x 1024');
    // Without its tail the cape of the coif would count as part of the rigid helm.
    const { tail: _, ...whole } = list.pieces.coif!;
    expect(problems(() => {}, whole)).toContain('they would go through a collar');
  });

  it('is refused with weights that do not add up', () => {
    expect(problems((g) => { const a = g.json.accessors![g.json.meshes![0]!.primitives[0]!.attributes.WEIGHTS_0!]!; viewBytes(g, a.bufferView!).fill(0, 0, 8); })).toMatch(/the weights of [12] vertices do not add up to 1/);
  });

  it('may not be cut from a body whose sides share a vertex', () => {
    const g = copy(body);
    const { indices } = g.json.meshes![0]!.primitives[0]!;
    // The first corner behind the cut becomes one from before it.
    const at = list.cuts.helm! * 3 * 2;
    viewBytes(g, g.json.accessors![indices!]!.bufferView!).fill(0, at, at + 2);
    expect(checkGearFile(list, g).problems.join()).toContain('cuts.helm: 1 vertices are used on both sides');
  });
});

describe('gear-check', () => {
  it('draws at the size of the game: 108 px per metre at 1080p', () => {
    // Seen from 47.7 degrees above, an upright metre is cos(47.7 deg) of a metre high.
    const { area } = look(layer('cloth', 0, sheet({ w: 1, h: 1, y: 0.5 })));
    expect(Math.sqrt(area / Math.cos((47.7 * Math.PI) / 180))).toBeGreaterThan(105);
    expect(Math.sqrt(area / Math.cos((47.7 * Math.PI) / 180))).toBeLessThan(114);
  });

  it('calls it a hole where one sees the back of a part, and nothing of the same part close behind it', () => {
    const inside = layer('hood', 0, sheet({ w: 0.2, h: 0.2, behind: true }));
    const open = look(inside);
    expect(open.holes).toBeGreaterThan(200);
    expect(open.marked).toEqual([open.holes, 0]);
    const wall = (z: number): Layer => layer('body', 0, sheet({ w: 0.6, h: 0.6, z }));
    expect(look(inside, wall(-0.2)).holes).toBe(open.holes);
    // The ray comes from above, so 2 cm behind an upright sheet are 3 cm along it.
    expect(look(inside, wall(-0.02)).holes).toBe(0);
    // The front of a hood behind its own back: one looks into a closed piece.
    const back = sheet({ w: 0.2, h: 0.2, behind: true });
    const front = sheet({ w: 0.6, h: 0.6, z: -0.2 });
    const join = (key: 'position' | 'uv' | 'joints' | 'weights'): number[] => [...Array.from(back[key]), ...Array.from(front[key])];
    const closed: SkinMesh = { ...back, position: join('position'), uv: join('uv'), joints: join('joints'), weights: join('weights'), index: [...Array.from(back.index), ...Array.from(front.index, (i) => i + 4)] };
    expect(look(layer('hood', 0, closed)).holes).toBe(0);
  });

  it('finds small patches of a lower layer inside a higher one, and only those', () => {
    const cloth = layer('new robe', 3, sheet({ w: 0.6, h: 0.6 }));
    const spot = (height: number, w: number, x = 0): Layer => layer('sleeve', height, sheet({ w, h: 0.05, x, z: 0.01 }));
    const seen = look(cloth, spot(1, 0.05));
    expect(seen.through).toBeGreaterThanOrEqual(12);
    expect(seen.through).toBeLessThanOrEqual(30);
    expect(seen.marked).toEqual([0, seen.through]);
    // An old plate counts as well as the shirt under it, a belt does not, nor does the cloth on top of a helm.
    expect(look(cloth, spot(2, 0.05)).through).toBe(seen.through);
    expect(look(cloth, spot(0, 0.05)).through).toBe(0);
    expect(look(cloth, spot(4, 0.05)).through).toBe(0);
    // Too large for a fault, at the rim of the cloth, and hidden behind it.
    expect(look(cloth, spot(1, 0.4)).through).toBe(0);
    expect(look(cloth, spot(1, 0.05, 0.3)).through).toBe(0);
    expect(look(cloth, layer('sleeve', 1, sheet({ w: 0.05, h: 0.05, z: -0.01 }))).through).toBe(0);
    // Two lower layers that touch are one patch: neither may excuse the other.
    expect(look(cloth, spot(1, 0.05), spot(2, 0.05, 0.05)).through).toBeGreaterThan(seen.through * 1.5);
  });

  it('finds what a new chest must cover at any size, but not where the chest is open', () => {
    const count = (over: SkinMesh, ...under: SkinMesh[]): number => {
      const hide = (l: Layer, kind: typeof UNDER | typeof OVER): Layer => ({ ...l, parts: l.parts.map((p) => ({ ...p, hide: kind })) });
      const fig = new Figure([hide(layer('new robe', 3, over, 'robe'), OVER), ...under.map((m, i) => hide(layer(`thigh ${i}`, 1, m), UNDER))], BONES);
      fig.skin(rows());
      const r = new Raster(320, 340, 1, 0.65);
      r.draw(fig.posed, fig.index, 0);
      const marks = new Uint8Array(320 * 340);
      const n = inspect(r, fig.label, fig.layers, marks, new Uint32Array(9), new Uint32Array(9), fig.hides, undefined, fig.arms).inside;
      // What is small enough for the count of patches as well keeps the mark of that one.
      expect(marks.filter((m) => m === INSIDE).length).toBe(n > 60 ? n : 0);
      return n;
    };
    const cloth = sheet({ w: 0.6, h: 0.6 });
    const thigh = (w: number, h: number, x = 0): SkinMesh => sheet({ w, h, x, z: 0.01 });
    // 0.4 m: `through` takes that for an opening that is meant.
    expect(count(cloth, thigh(0.4, 0.4))).toBeGreaterThan(1000);
    expect(count(cloth, thigh(0.06, 0.06))).toBeGreaterThan(15);
    expect(count(cloth, thigh(0.03, 0.03))).toBe(0);
    // Two that touch are one patch, one that reaches the rim of the cloth is none.
    expect(count(cloth, thigh(0.03, 0.06, -0.015), thigh(0.03, 0.06, 0.015))).toBeGreaterThan(15);
    expect(count(cloth, thigh(0.2, 0.2, 0.25))).toBe(0);
    // The gap between a bent arm and the body: the right half of this cloth is a sleeve.
    const sleeved = sheet({ w: 0.6, h: 0.6, cell: 0.05, onArm: true });
    expect(count(sleeved, thigh(0.1, 0.1))).toBe(0);
    expect(count(sleeved, thigh(0.1, 0.1, -0.15))).toBe(count(cloth, thigh(0.1, 0.1, -0.15)));
    expect(count(cloth, thigh(0.1, 0.1))).toBeGreaterThan(60);
  });

  it('counts the worst view as the mean over the places inside a pixel', () => {
    // Around 60 px, where the patch counts fully or not at all.
    const spot = (w: number): Figure => new Figure([layer('new robe', 3, sheet({ w: 0.6, h: 0.6 })), layer('sleeve', 1, sheet({ w, h: 0.1, z: 0.01 }))], BONES);
    const poses = allPoses(['idle']).slice(0, 1);
    const seen = Array.from({ length: 24 }, (_, i) => check(spot(0.06 + i * 0.002), { rows: rows(), pose: () => {} }, poses).through.worst(1)[0]?.pixels ?? 0);
    expect(Math.max(...seen)).toBeGreaterThan(45);
    expect(seen.at(-1)).toBe(0);
    // Without the mean every value is either the whole patch or nothing.
    expect(seen.filter((n) => n > 5 && n < 40).length).toBeGreaterThan(0);
  });

  it('refuses a figure that reaches out of the picture', () => {
    const fig = new Figure([layer('new hauberk', 3, sheet({ w: 0.2, h: 1, cell: 0.1, onArm: true }), 'hauberk')], BONES);
    expect(() => check(fig, { rows: rows(5), pose: () => {} }, allPoses(['idle']))).toThrow('reaches out of the picture in idle .03, yaw 0: does a vertex hang on the wrong bone?');
  });

  it('measures how far new cloth is pulled, and leaves out what hangs on one bone', () => {
    const rig = (side: number): { rows: Float64Array; pose(): void } => ({ rows: rows(side), pose: () => {} });
    const poses = allPoses(['idle']).slice(0, 2);
    // Two columns of cells: every edge in the middle has one end on the arm, 0.1 m from the other.
    const cloth = new Figure([layer('new hauberk', 3, sheet({ w: 0.2, h: 1, cell: 0.1, onArm: true }), 'hauberk')], BONES);
    expect(check(cloth, rig(0), poses).stretch).toMatchObject([{ name: 'hauberk', limit: 2.6, value: 1 }]);
    expect(check(cloth, rig(0.2), poses).stretch[0]!.value).toBeCloseTo(3, 4);
    const mantle = new Figure([layer('new mantle_frost', 3, sheet({ w: 0.2, h: 1, cell: 0.1, onArm: true }), 'mantle_frost')], BONES);
    expect(check(mantle, rig(0), poses).stretch[0]!.limit).toBe(3);
    expect(new Figure([layer('new greathelm', 0, sheet({ w: 0.2, h: 0.2, cell: 0.1 }), 'greathelm')], BONES).cloth).toEqual([]);
  });

  it('refuses a piece on a foreign skeleton and one of another size than gear.json says', () => {
    const mesh = sheet({ w: 0.2, h: 0.2 });
    expect(() => new Figure([layer('new coif', 0, { ...mesh, bones: ['root', 'wing'] }, 'coif')], BONES)).toThrow('coif hangs on a bone that the hero does not have: wing');
    expect(() => new Figure([{ mesh, from: 0, to: 2, parts: [{ name: 'new coif', triangles: 3, layer: 0 }], piece: 'coif' }], BONES)).toThrow('coif has 2 triangles, gear.json says 3');
  });

  it('walks through every clip, casts over running legs and turned hips', () => {
    const poses = allPoses(Array.from({ length: 15 }, (_, i) => (i ? `clip${i}` : 'run')));
    expect(poses).toHaveLength(328);
    expect(poses.filter((p) => p.lower !== p.upper)).toHaveLength(192);
    expect(Math.max(...poses.map((p) => Math.abs(p.twist)))).toBe(1.2);
  });
});
