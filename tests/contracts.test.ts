import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { REQUIRED_SOCKETS, validateAnimEvents, validateAssetManifest, validateCharacter, type AnimEventsFile, type AssetManifest } from '@/contracts/asset-manifest.schema';
import { validateAudioManifest, type AudioManifest } from '@/contracts/audio-manifest';
import { DEFAULT_SHAPE, GEAR_HEROES, GEAR_SHAPES } from '@/contracts/gear';
import { KIT, type KitPieceId } from '@/contracts/kit';
import { disposeTree, loadCharacter, WEAPON_BASES } from '@/game/render/character-loader';
import { createKit } from '@/game/render/kit-loader';
import {
  ASSETS_DIR, buildManifest, CHARACTERS, checkAssets, checkCharacter, checkKitFile, checkWeapon, classify, GEAR_DOWNLOAD, glbProblems, imageSize, KIT_FLAMES, listFiles, LOCK_FILE, measureBounds, PRIVATE_HASHES, readGlb, readLock, sha256, worldMatrices, writeAtomic, printJson, type Glb,
} from '../scripts/asset-manifest';
import { buildTables, fillTables } from '../scripts/export-spec';
import {
  addSockets, CLIP_NAMES, dropClips, findBone, insideOf, licenceProblems, mapClip, mergeClips, readWav, SLOT_CUES, stripTravel, syncFromStudio, toClipEvents, toCue, toMono, unpack, validateSheet, vrmProblems, writeGlb, writeWav,
  type ImportSheet, type SheetAsset, type StudioClip,
} from '../scripts/sync-from-studio';
import { figure, figureBytes, type FigureOptions } from './fixtures/studio/humanoid';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = join(ROOT, 'tests/fixtures/studio');
const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as T;
const good = fixture<AnimEventsFile>('anim-events.good.json');

// Many of these write and hash real files; a busy machine needs more than the default.
vi.setConfig({ testTimeout: 60_000 });

const work = mkdtempSync(join(tmpdir(), 'mourngate-contracts-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
let count = 0;
const folder = (files: Record<string, string | Uint8Array> = {}): string => {
  const dir = join(work, `case-${count++}`);
  mkdirSync(dir, { recursive: true });
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), data);
  }
  return dir;
};
const snapshot = (dir: string): string => listFiles(dir).map((f) => `${f} ${sha256(readFileSync(join(dir, f)))}`).join('\n');
const tone = (channels = 2, gain = 8000): Buffer => writeWav({ rate: 48000, channels, samples: Int16Array.from({ length: 480 * channels }, (_, i) => Math.round(Math.sin(i / 9) * gain)) });

const CLIPS: FigureOptions['clips'] = [
  { name: 'idle', seconds: 2 }, { name: 'run', seconds: 0.6, travel: 3.3 }, { name: 'atk1', seconds: 0.5 }, { name: 'atk2', seconds: 1 }, { name: 'cheer', seconds: 1 },
];
/** The plain export folder that import.json describes. */
const exportFolder = (figureOptions: FigureOptions = {}, more: Record<string, string | Uint8Array> = {}): string => folder({
  'import.json': readFileSync(join(FIXTURES, 'import.json')), 'clips.json': readFileSync(join(FIXTURES, 'clips.json')), 'slots.json': readFileSync(join(FIXTURES, 'slots.json')),
  'figure.glb': figureBytes({ rig: 'vrm', clips: CLIPS, ...figureOptions }),
  'sfx_hit_light_1.wav': tone(), 'sfx_hit_light_2.wav': tone(2, 9000), 'sfx_ui_click_confirm_1.wav': tone(), ...more,
});
const project = (): string => { const dir = join(folder(), 'public/assets'); mkdirSync(dir, { recursive: true }); return dir; };
const sheetOf = (asset: Partial<SheetAsset>, licence: object = { licence: 'project-made', origin: 'test', approvedOn: '2026-12-25' }): string =>
  JSON.stringify({ schema: 'mourngate-import/1', licence, assets: [{ id: 'husk', kind: 'character', file: 'figure.glb', height: 1.6, ...asset }] });

describe('contract validators', () => {
  it('accept the good files', () => {
    expect(validateAnimEvents(good)).toEqual([]);
    expect(validateCharacter([...REQUIRED_SOCKETS, 'root'], Object.keys(good.clips), good)).toEqual([]);
    const audio: AudioManifest = { version: 1, cues: [{ id: 'a', files: ['a.ogg'], category: 'ui', cooldownMs: 0, maxConcurrent: 1, pitchJitter: 0, volumeDb: 0, spatial: false, source: 'procedural' }] };
    expect(validateAudioManifest(audio)).toEqual([]);
  });

  it('name every fault of the broken anim-events file', () => {
    const text = validateAnimEvents(fixture('anim-events.broken.json')).join('\n');
    for (const part of ['version', 'character', 'height', 'idle.duration', 'idle.loop', 'run.events', 'hit_end before hit_start', 'must be within t..1', 'unknown "explode"', '.t: must be within 0..1', '.socket']) expect(text).toContain(part);
  });

  it('refuse characters with missing sockets or clips on one side only', () => {
    const out = validateCharacter(REQUIRED_SOCKETS.slice(1), ['idle', 'run', 'cheer'], good);
    expect(out).toEqual(['missing socket Socket_RightHand', 'anim-events names clip "attack1" that the GLB lacks', 'clip "cheer" has no entry in anim-events']);
  });

  it('refuse private, escaping and malformed manifest entries', () => {
    const entry = { id: 'a', kind: 'icon', path: 'ui/a.png', bytes: 1, sha256: 'a'.repeat(64), source: 'blender', licence: 'project-made' };
    expect(validateAssetManifest({ version: 1, assets: [entry] })).toEqual([]);
    for (const bad of [{ path: '../a.png' }, { path: '/etc/passwd' }, { sha256: 'xyz' }, { bytes: 0 }, { licence: 'user-private' }, { kind: 'film' }, { source: 'internet' }, { licence: 'free' }, { source: 'upstream' }]) expect(validateAssetManifest({ version: 1, assets: [{ ...entry, ...bad }] })).toHaveLength(1);
    expect(validateAssetManifest({ version: 1, assets: [{ ...entry, kind: 'font', source: 'upstream', licence: 'third-party' }] })).toEqual([]);
    expect(validateAssetManifest({ version: 1, assets: [entry, entry] })).toHaveLength(1);
  });
});

describe('GLB reader', () => {
  it('refuses what is not a complete GLB 2 file', () => {
    const bytes = figureBytes();
    expect(() => readGlb(Buffer.from('hello'))).toThrow('not a GLB');
    expect(() => readGlb(bytes.subarray(0, bytes.length - 4))).toThrow('header says');
    const old = Buffer.from(bytes);
    old.writeUInt32LE(1, 4);
    expect(() => readGlb(old)).toThrow('version 1');
  });

  it('survives a round trip and measures skinned bounds', () => {
    const box = measureBounds(readGlb(writeGlb(figure({ scale: 2, lift: 0.1 }))));
    expect(box?.min.y).toBeCloseTo(0.2, 5);
    expect(box?.max.y).toBeCloseTo(3.4, 5);
    expect(box?.max.x).toBeCloseTo(0.6, 5);
  });

  it('refuses a node that is its own ancestor', () => {
    const { json } = figure();
    json.nodes?.[5] && (json.nodes[5].children = [2]);
    expect(() => worldMatrices(json)).toThrow('not a tree');
  });

  it('reads picture sizes from file headers', () => {
    const png = Buffer.alloc(40);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(1024, 16);
    png.writeUInt32BE(512, 20);
    expect(imageSize(png)).toEqual([1024, 512]);
    const webp = Buffer.alloc(40);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(2047, 24, 3);
    webp.writeUIntLE(1023, 27, 3);
    expect(imageSize(webp)).toEqual([2048, 1024]);
    expect(imageSize(Buffer.alloc(40))).toBeNull();
  });
});

/** Meshopt vertex codec, version 0, with every byte group stored raw. The files at hand are small enough for one block. */
function pack(data: Uint8Array, stride: number): Uint8Array {
  const count = data.length / stride;
  const groups = Math.ceil(count / 16);
  const out: number[] = [0xa0];
  for (let k = 0; k < stride; k++) {
    for (let g = 0; g < Math.ceil(groups / 4); g++) out.push(0xff);
    for (let i = 0; i < groups * 16; i++) {
      const d = i < count ? (((data[i * stride + k]! - (i > 0 ? data[(i - 1) * stride + k]! : data[k]!)) << 24) >> 24) : 0;
      out.push(((d << 1) ^ (d >> 7)) & 0xff);
    }
  }
  return Uint8Array.from([...out, ...new Array<number>(Math.max(0, 32 - stride)).fill(0), ...data.subarray(0, stride)]);
}

describe('meshopt files', () => {
  it('are unpacked, because the game loads GLBs without a decoder', async () => {
    const plain = figure({ rig: 'vrm', clips: CLIPS });
    const packed = structuredClone(plain);
    const at = packed.json.meshes![0]!.primitives[0]!.attributes.POSITION!;
    const view = packed.json.bufferViews![packed.json.accessors![at]!.bufferView!]!;
    const data = pack(plain.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength), 12);
    const from = Math.ceil(packed.bin.length / 4) * 4;
    packed.bin = Buffer.concat([packed.bin, Buffer.alloc(from - packed.bin.length), data]);
    Object.assign(view, { buffer: 1, byteOffset: 0, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: from, byteLength: data.length, byteStride: 12, count: view.byteLength / 12, mode: 'ATTRIBUTES' } } });
    packed.json.buffers!.push({ byteLength: view.byteLength });
    packed.json.extensionsRequired = packed.json.extensionsUsed = ['EXT_meshopt_compression'];
    expect(glbProblems(packed.json)).toHaveLength(1);

    const assets = project();
    const r = await syncFromStudio({ from: exportFolder({}, { 'figure.glb': writeGlb(packed) }), assets, only: 'husk' });
    expect(r.ok, r.report).toBe(true);
    const back = readGlb(readFileSync(join(assets, 'characters/husk/husk.glb')));
    expect(back.json.buffers).toHaveLength(1);
    expect(glbProblems(back.json)).toEqual([]);
    expect(measureBounds(back)).toEqual(measureBounds(plain));
    expect(unpack(back)).toBe(false);
  });
});

describe('weapons', () => {
  const blade = (size: [number, number, number], y: number, sockets: [number, number] | null = [0.3, 1.4]): Glb => {
    const glb = figure({ clips: [] });
    const v = [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((c) => [(a * size[0]) / 2, y + (b * size[1]) / 2, (c * size[2]) / 2]))).flat();
    glb.bin = Buffer.from(Float32Array.from(v).buffer);
    glb.json = {
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
      nodes: [{ name: 'greatsword', mesh: 0, children: sockets ? [1, 2] : [] }, ...(sockets ? [{ name: 'Socket_Weapon_Base', translation: [0, sockets[0], 0] }, { name: 'Socket_Weapon_Tip', translation: [0, sockets[1], 0] }] : [])],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3' }], bufferViews: [{ buffer: 0, byteLength: 96 }], buffers: [{ byteLength: 96 }],
    };
    return glb;
  };
  it('stand along +Y with the grip at the origin', () => {
    expect(checkWeapon('greatsword', blade([0.36, 1.65, 0.06], 0.6))).toEqual({ problems: [], warnings: [] });
    expect(checkWeapon('greatsword', blade([0.36, 1.65, 0.06], 0.6, null)).warnings).toHaveLength(1);
    expect(checkWeapon('greatsword', blade([1.65, 0.36, 0.06], 0.1)).problems.join()).toContain('along +Y');
    expect(checkWeapon('greatsword', blade([0.36, 1.65, 0.06], -0.6)).problems.join()).toContain('grip');
    expect(checkWeapon('greatsword', blade([36, 165, 6], 60)).problems.join()).toContain('scale');
    expect(checkWeapon('greatsword', blade([0.36, 1.65, 0.06], 0.6, [0.3, 2.4])).problems.join()).toContain('trail');
    expect(checkWeapon('spoon', blade([0.36, 1.65, 0.06], 0.6)).problems.join()).toContain('no item');
  });
  it('go where the loader looks for them', async () => {
    const assets = project();
    const sheet = JSON.stringify({ schema: 'mourngate-import/1', licence: { licence: 'project-made', origin: 'test', approvedOn: '2026-12-25' }, assets: [{ id: 'greatsword', kind: 'weapon', file: 'sword.glb' }] });
    const r = await syncFromStudio({ from: folder({ 'import.json': sheet, 'sword.glb': writeGlb(blade([0.36, 1.65, 0.06], 0.6)) }), assets });
    expect(r.written, r.report).toEqual(['characters/weapon-greatsword/weapon-greatsword.glb']);
    expect(checkAssets(assets).problems.filter((p) => p.includes('weapon'))).toEqual([]);
  });
});

describe('sockets', () => {
  it('hangs the five sockets on a VRM humanoid, whatever its nodes are called', () => {
    const glb = figure({ rig: 'vrm' });
    const r = addSockets(glb, 1.6);
    expect(r.problems).toEqual([]);
    expect(r.added).toHaveLength(5);
    const names = glb.json.nodes?.map((n) => n.name) ?? [];
    const world = worldMatrices(glb.json);
    const at = (s: string): Vector3 => new Vector3().setFromMatrixPosition(world[names.indexOf(s)]!);
    expect(at('Socket_Ground').length()).toBeLessThan(1e-6);
    expect(at('Socket_Head').y).toBeCloseTo(1.6, 5);
    expect(at('Socket_Chest').y).toBeGreaterThan(1.2);
    // T-pose facing +Z: the right hand is at -X, the grip lies beyond the wrist and on the palm side, which looks down.
    expect(at('Socket_RightHand').x).toBeCloseTo(-0.71, 2);
    expect(at('Socket_LeftHand').x).toBeCloseTo(0.71, 2);
    expect(at('Socket_RightHand').y).toBeLessThan(1.3);
    expect(at('Socket_LeftHand').y).toBeLessThan(1.3);
    const [x, y, z] = [new Vector3(), new Vector3(), new Vector3()];
    world[names.indexOf('Socket_RightHand')]?.extractBasis(x, y, z);
    expect(x.x).toBeCloseTo(-1, 5);
    expect(y.z).toBeCloseTo(1, 5);
  });

  it('keeps existing sockets, follows overrides and explains a missing bone', () => {
    const kept = addSockets(figure({ sockets: ['Socket_Head'] }), 1.6);
    expect(kept.added.some((s) => s.startsWith('Socket_Head'))).toBe(false);
    const glb = figure();
    for (const n of glb.json.nodes ?? []) if (n.name === 'hand_R') n.name = 'claw';
    expect(addSockets(structuredClone(glb), 1.6).problems[0]).toContain('no rightHand bone');
    const own = addSockets(glb, 1.6, { Socket_RightHand: { bone: 'claw', offset: [0, 0.5, 0] } });
    expect(own.problems).toEqual([]);
  });

  it('knows the bone names of common rigs', () => {
    for (const [name, bone] of [['mixamorig:RightHand', 'rightHand'], ['Hand_R', 'rightHand'], ['hand.R', 'rightHand'], ['mixamorig:Spine2', 'chest'], ['LeftHand', 'leftHand']] as const) {
      expect(findBone({ asset: { version: '2.0' }, nodes: [{ name: 'x' }, { name }] }, bone)).toBe(1);
    }
  });

  it('refuses a rig whose bones carry a scale', () => {
    const glb = figure();
    (glb.json.nodes?.[0] as { scale?: number[] }).scale = [0.01, 0.01, 0.01];
    expect(addSockets(glb, 1.6).problems.join()).toContain('scaled by 0.010');
  });
});

describe('clips and events', () => {
  const clips = fixture<{ clips: StudioClip[] }>('clips.json').clips;

  it('maps studio names, drops the known extras and reports the rest', () => {
    expect(['atk1', 'dash', 'Armature|Run', 'die'].map((n) => mapClip(n))).toEqual(['attack1', 'evade', 'run', 'death']);
    expect(mapClip('combo')).toBeNull();
    expect(mapClip('moonwalk')).toBeUndefined();
    expect(mapClip('moonwalk', { moonwalk: 'walk' })).toBe('walk');
  });

  it('converts seconds: swings, cancel, cues, hit-stop', () => {
    const r = toClipEvents(clips[2]!, 'attack1', { slash: { type: 'vfx_spawn', id: 'slash' } });
    expect(r.clip).toMatchObject({ duration: 0.5, loop: false });
    expect(r.clip.events.map((e) => [e.type, e.t, e.end])).toEqual([['vfx_spawn', 0.28, undefined], ['hit_start', 0.3, undefined], ['hit_end', 0.5, undefined], ['cancel_window', 0.7, 1]]);
    expect(r.notes.join()).toContain('petal');
    expect(r.notes.join()).toContain('hit-stop');
  });

  it('converts frames and derives the hit window and the cancel start', () => {
    const r = toClipEvents(clips[3]!, 'attack2');
    expect(r.clip.duration).toBe(1);
    expect(r.clip.events.map((e) => e.t)).toEqual([0.3167, 0.4833, 0.5667]);
    expect(r.notes).toHaveLength(2);
  });

  it('gives running clips their stride and footsteps', () => {
    const r = toClipEvents(clips[1]!, 'run');
    expect(r.clip).toMatchObject({ loop: true, stride: 3.3 });
    expect(r.clip.events.map((e) => e.type)).toEqual(['footstep', 'footstep']);
  });

  it.each(['root', 'hips'] as const)('takes the travel out of the %s', (mover) => {
    const glb = figure({ mover, clips: [{ name: 'run', seconds: 1, travel: 3 }, { name: 'idle', seconds: 1 }] });
    const r = stripTravel(glb);
    expect(r.problems).toEqual([]);
    expect(r.travel.get('run')).toBeCloseTo(3, 5);
    expect(r.travel.has('idle')).toBe(false);
    expect(stripTravel(glb).travel.size).toBe(0);
  });

  it('removes a clip with its data and leaves the rest readable', () => {
    const glb = figure({ clips: [{ name: 'cheer', seconds: 1 }, { name: 'idle', seconds: 2 }] });
    const before = glb.bin.length;
    const box = measureBounds(glb);
    dropClips(glb, (c) => c.name === 'idle');
    expect(glb.json.animations?.map((c) => c.name)).toEqual(['idle']);
    expect(glb.bin.length).toBeLessThan(before + 8);
    expect(measureBounds(readGlb(writeGlb(glb)))).toEqual(box);
  });

  it('merges clips from a second file by bone name', () => {
    const glb = figure({ clips: [] });
    expect(mergeClips(glb, figure({ clips: [{ name: 'walk', seconds: 1.5 }] }))).toEqual([]);
    const back = readGlb(writeGlb(glb));
    expect(back.json.animations?.[0]?.name).toBe('walk');
    expect(measureBounds(back)?.max.y).toBeCloseTo(1.6, 5);
    const other = figure({ clips: [{ name: 'walk', seconds: 1 }] });
    (other.json.nodes?.[1] as { name: string }).name = 'tail';
    expect(mergeClips(figure(), other)[0]).toContain('"tail"');
  });
});

describe('licence', () => {
  const made = { licence: 'project-made', origin: 'us', approvedOn: '2026-12-25' };
  it('lets approved project files, releases and free third-party files in', () => {
    expect(licenceProblems(made, false)).toEqual([]);
    expect(licenceProblems({ licence: 'project-made', origin: 'us' }, true)).toEqual([]);
    expect(licenceProblems({ licence: 'third-party', origin: 'them', terms: 'CC0-1.0' }, false)).toEqual([]);
    expect(licenceProblems({ licence: 'third-party', origin: 'them', terms: 'CC-BY-4.0', credit: 'Them' }, false)).toEqual([]);
  });
  it.each([
    ['no record', undefined, 'no licence record'],
    ['user-private', { licence: 'user-private', origin: 'us' }, 'user-private'],
    ['unrecorded', { licence: 'unrecorded', origin: '' }, 'unrecorded'],
    ['no approval', { licence: 'project-made', origin: 'us' }, 'approval'],
    ['no terms', { licence: 'third-party', origin: 'them' }, 'without terms'],
    ['studio code licence', { licence: 'third-party', origin: 'them', terms: 'AGPL-3.0' }, 'do not allow'],
    ['non-commercial', { licence: 'third-party', origin: 'them', terms: 'CC BY-NC 4.0' }, 'do not allow'],
    ['no credit', { licence: 'third-party', origin: 'them', terms: 'CC-BY-4.0' }, 'credit'],
  ])('refuses: %s', (_, record, text) => {
    expect(licenceProblems(record, false).join()).toContain(text);
  });
  it('takes only terms it knows, whatever the spelling', () => {
    const problems = (terms: string): string => licenceProblems({ licence: 'third-party', origin: 'them', terms, credit: 'Them' }, false).join();
    for (const terms of ['CC0', 'CC0 1.0', 'PDDL-1.0', 'The Unlicense', 'CC BY 4.0', 'CC-BY-3.0', 'MIT', 'MIT License', 'BSD-3-Clause', 'Apache-2.0', 'Apache License 2.0', 'OFL-1.1']) expect(problems(terms), terms).toBe('');
    for (const terms of ['AGPLv3', 'GPLv3', 'GPL3', 'GPL-3.0-or-later', 'LGPLv2.1', 'CC BY-NC4', 'CC-BY-NC-SA-4.0', 'CC-BY-ND-4.0', 'CC-BY-SA-4.0', 'CC-BY-4.0, not for games', 'MIT or GPLv3', 'MPL-2.0', 'free for personal use', 'ask me']) {
      expect(problems(terms), terms).toContain('do not allow');
    }
  });
  it('believes the VRM over the record', () => {
    expect(vrmProblems(figure({ rig: 'vrm' }).json)).toEqual([]);
    expect(vrmProblems(figure({ rig: 'vrm', meta: { allowRedistribution: false } }).json).join()).toContain('forbids redistribution');
    expect(vrmProblems(figure({ rig: 'vrm', meta: { modification: 'prohibited' } }).json).join()).toContain('forbids changes');
    expect(vrmProblems({ asset: { version: '2.0' }, extensions: { VRM: {} } })).toHaveLength(1);
  });
});

describe('paths', () => {
  it('stay inside the source folder', () => {
    const dir = folder({ 'a.glb': 'x', 'sub/b.glb': 'x' });
    const outside = folder({ 'secret.glb': 'x' });
    symlinkSync(join(outside, 'secret.glb'), join(dir, 'link.glb'));
    expect(insideOf([dir], 'sub/b.glb')).toBe(join(dir, 'sub/b.glb'));
    expect(insideOf([dir], 'none.glb')).toBeNull();
    for (const bad of ['../a.glb', 'sub/../../a.glb', '/etc/passwd', '..\\a.glb', '', 'link.glb']) expect(() => insideOf([dir], bad)).toThrow();
  });
  it('are checked in the sheet', () => {
    const out = validateSheet(fixture('import-broken.json'));
    expect(out.map((p) => p.match(/assets\[\d\](?:\.\w+)?/)?.[0])).toEqual(['assets[0].id', 'assets[1].kind', 'assets[2].height', 'assets[3].target', 'assets[4].clips']);
    expect(validateSheet(fixture<ImportSheet>('import.json'))).toEqual([]);
  });
});

describe('release folder', () => {
  const make = (change: (m: { files: Record<string, unknown>[]; approvals: number[] }) => void = () => undefined, extra: Record<string, string> = {}): { dir: string; map: string } => {
    const root = folder();
    const dir = join(root, 'releases/husk/3');
    mkdirSync(dir, { recursive: true });
    const glb = figureBytes({ clips: [{ name: 'idle', seconds: 2, extras: { fps: 60, frames: 120, loop: true, travel: 0, hits: [] } }] });
    const m = {
      projectId: 'demo', schema: 'tt-bundle/1', bundleId: 'husk', version: 3, studioCommit: 'c'.repeat(40), sdkRange: '1.x', approvals: [1, 2],
      files: [{ id: 'husk/figure.glb', path: 'figure.glb', bytes: glb.length, sha256: sha256(glb), scope: 'redistributable' }] as Record<string, unknown>[],
    };
    change(m);
    const raw = JSON.stringify(m);
    writeFileSync(join(dir, 'manifest.json'), raw);
    writeFileSync(join(dir, 'figure.glb'), glb);
    for (const [name, data] of Object.entries(extra)) writeFileSync(join(dir, name), data);
    writeFileSync(join(root, 'published.json'), JSON.stringify({ projectId: 'demo', releases: [{ name: 'husk', version: 3, hash: sha256(raw) }] }));
    const map = join(root, 'sheet.json');
    writeFileSync(map, sheetOf({}, { licence: 'project-made', origin: 'studio release' }));
    return { dir, map };
  };
  const run = ({ dir, map }: { dir: string; map: string }) => syncFromStudio({ from: dir, map, assets: project() });

  it('is imported when every hash fits', async () => {
    const r = await run(make());
    expect(r.report).toContain('release husk@3, studio cccccccc');
    expect(r.ok).toBe(true);
    expect(r.written).toEqual(['characters/husk/husk.glb', 'characters/husk/anim-events.json']);
  });
  it.each<[string, Parameters<typeof make>, string]>([
    ['a changed file', [(m) => { (m.files[0] as { sha256: string }).sha256 = 'f'.repeat(64); }], 'does not match its hash'],
    ['a wrong size', [(m) => { (m.files[0] as { bytes: number }).bytes = 5; }], 'the manifest says 5'],
    ['an extra file', [undefined, { 'more.json': '{}' }], 'more.json is not in the manifest'],
    ['a path that climbs out', [(m) => { m.files.push({ path: '../../../sheet.json', bytes: 1, sha256: '', scope: 'redistributable' }); }], 'not a plain file name'],
    ['a private file', [(m) => { (m.files[0] as { scope: string }).scope = 'private'; }], 'only redistributable'],
    ['a missing approval', [(m) => { m.approvals = [1]; }], 'approvals'],
  ])('is refused as a whole: %s', async (_, args, text) => {
    const r = await run(make(...args));
    expect(r.ok).toBe(false);
    expect(r.written).toEqual([]);
    expect(r.report).toContain(text);
  });
  it('is refused when it was taken back or its manifest was changed', async () => {
    const a = make();
    writeFileSync(resolve(a.dir, '../../../published.json'), JSON.stringify({ releases: [] }));
    expect((await run(a)).report).toContain('not in published.json');
    const b = make();
    writeFileSync(join(b.dir, 'manifest.json'), `${readFileSync(join(b.dir, 'manifest.json'), 'utf8')} `);
    expect((await run(b)).report).toContain('does not match published.json');
  });
});

describe('finished character folder', () => {
  it('reads the LOD folder made from its VRM, merges clips and takes the lower levels along', async () => {
    const vrm = figureBytes({ rig: 'vrm', clips: [] });
    const hash = sha256(vrm);
    const lod = `work/lod/${hash}`;
    const levels = ['lod0.glb', 'lod1.glb', 'lod2.glb'].map((file) => ({ file, bytes: vrm.length }));
    const dir = folder({
      'hero.vrm': vrm, [`${lod}/lod0.glb`]: vrm, [`${lod}/lod1.glb`]: vrm, [`${lod}/lod2.glb`]: vrm,
      [`${lod}/report.json`]: JSON.stringify({ version: 1, source: hash, levels, passed: true }), 'clips.glb': figureBytes({ rig: 'vrm', clips: [{ name: 'idle', seconds: 2 }] }),
      'import.json': sheetOf({ file: 'lod0.glb', lods: ['lod1.glb', 'lod2.glb'], clipFile: 'clips.glb' }),
    });
    const assets = project();
    const r = await syncFromStudio({ from: dir, assets });
    expect(r.ok, r.report).toBe(true);
    expect(listFiles(assets)).toEqual(expect.arrayContaining(['characters/husk/husk.glb', 'characters/husk/husk.lod1.glb', 'characters/husk/husk.lod2.glb']));
    writeFileSync(join(dir, lod, 'report.json'), JSON.stringify({ version: 1, source: hash, levels, passed: false }));
    expect((await syncFromStudio({ from: dir, assets: project() })).report).toContain('did not pass');
  });
});

describe('plain export folder', () => {
  it('is converted, repeatable and only read', async () => {
    const from = exportFolder();
    const before = snapshot(from);
    const assets = project();
    const dry = await syncFromStudio({ from, assets, dryRun: true });
    expect(dry.report).toContain('dry run');
    expect(listFiles(assets)).toEqual([]);

    const r = await syncFromStudio({ from, assets });
    expect(r.ok, r.report).toBe(true);
    const glb = readGlb(readFileSync(join(assets, 'characters/husk/husk.glb')));
    const events = JSON.parse(readFileSync(join(assets, 'characters/husk/anim-events.json'), 'utf8')) as AnimEventsFile;
    expect(checkCharacter('husk', glb, events)).toEqual({ problems: [], warnings: [] });
    expect(Object.keys(events.clips)).toEqual(['idle', 'run', 'attack1', 'attack2']);
    expect(events.clips.run?.stride).toBe(3.3);

    const audio = JSON.parse(readFileSync(join(assets, 'audio/audio-manifest.json'), 'utf8')) as AudioManifest;
    expect(audio.cues.map((c) => c.id)).toEqual(['impact.flesh', 'ui.click']);
    expect(readWav(readFileSync(join(assets, 'audio/studio/impact.flesh-1.wav'))).channels).toBe(1);
    expect(readWav(readFileSync(join(assets, 'audio/studio/ui.click-1.wav'))).channels).toBe(2);

    const manifest = JSON.parse(readFileSync(join(assets, 'manifest.json'), 'utf8')) as AssetManifest;
    expect(validateAssetManifest(manifest)).toEqual([]);
    expect(manifest.assets.find((a) => a.id === 'husk')).toMatchObject({ source: 'aaa-studio', licence: 'project-made' });
    expect(manifest.assets.find((a) => a.id.includes('ui.click'))).toMatchObject({ licence: 'third-party' });
    expect(readFileSync(join(assets, LOCK_FILE), 'utf8')).not.toContain(work);

    const after = snapshot(assets);
    const again = await syncFromStudio({ from, assets });
    expect(again.report).toContain('nothing written');
    expect(again.written).toEqual([]);
    expect(snapshot(assets)).toBe(after);
    expect(snapshot(from)).toBe(before);
    expect(readdirSync(dirname(dirname(assets)))).toEqual(['public']);
  });

  it('makes a character that the loader of the game accepts', async () => {
    const assets = project();
    const r = await syncFromStudio({ from: exportFolder(), assets, only: 'husk' });
    expect(r.report).toContain('J_1 is now hips');
    vi.stubGlobal('fetch', (url: string) => Promise.resolve(new Response(readFileSync(join(assets, url)))));
    const husk = await loadCharacter('husk', '/characters');
    vi.unstubAllGlobals();
    expect(husk.standIn).toBe(false);
    expect(husk.height).toBe(1.6);
    for (const name of [...REQUIRED_SOCKETS, 'hips', 'head']) expect(husk.root.getObjectByName(name), name).toBeDefined();
    const hand = husk.root.getObjectByName('Socket_RightHand')!.getWorldPosition(new Vector3());
    expect(hand.toArray().map((v) => Math.round(v * 100) / 100)).toEqual([-0.71, 1.28, 0]);
    const [idle, run] = [husk.clips[0]!, husk.clips[2]!];
    expect([idle.loop, run.stride, run.duration]).toEqual([true, 3.3, expect.closeTo(0.6, 5)]);
    expect(husk.clips[3]!.hitStart).toBe(0.3);
    disposeTree(husk.root);
  });

  it('imports one asset with --only and refuses an unknown name', async () => {
    const assets = project();
    const r = await syncFromStudio({ from: exportFolder(), assets, only: 'husk' });
    expect(r.written.every((f) => f.startsWith('characters/husk/'))).toBe(true);
    expect((await syncFromStudio({ from: exportFolder(), assets, only: 'dragon' })).report).toContain('no asset "dragon"');
  });

  it('keeps hand-made files unless forced, and writes nothing else either', async () => {
    const from = exportFolder();
    const assets = project();
    await syncFromStudio({ from, assets });
    const file = join(assets, 'characters/husk/anim-events.json');
    writeFileSync(file, '{"mine":true}');
    rmSync(join(assets, 'characters/husk/husk.glb'));
    const r = await syncFromStudio({ from, assets });
    expect(r.ok).toBe(false);
    expect(r.report).toContain('changed by hand');
    expect(existsSync(join(assets, 'characters/husk/husk.glb'))).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe('{"mine":true}');
    expect((await syncFromStudio({ from, assets, force: true })).ok).toBe(true);
    expect(validateAnimEvents(JSON.parse(readFileSync(file, 'utf8')))).toEqual([]);
  });

  it('puts everything back when one file cannot be written', async () => {
    const assets = project();
    writeFileSync(join(assets, 'audio'), 'a file where a folder should be');
    const r = await syncFromStudio({ from: exportFolder(), assets });
    expect(r.ok).toBe(false);
    expect(r.report).toContain('the folder is as it was');
    expect(listFiles(assets)).toEqual(['audio']);
    expect(readdirSync(dirname(dirname(assets)))).toEqual(['public']);
  });

  it('updates its own files when the source changes', async () => {
    const from = exportFolder();
    const assets = project();
    await syncFromStudio({ from, assets });
    const clips = fixture<{ clips: StudioClip[] }>('clips.json');
    clips.clips[2]!.cancel = 0.4;
    writeFileSync(join(from, 'clips.json'), JSON.stringify(clips));
    const r = await syncFromStudio({ from, assets });
    expect(r.written).toEqual(['characters/husk/anim-events.json']);
  });

  it('replaces a baked cue only by force, touches no other cue and cleans up its own takes', async () => {
    const mine = { id: 'ui.click', files: ['ui.click_1.ogg'], category: 'ui', cooldownMs: 1, maxConcurrent: 1, pitchJitter: 0, volumeDb: -9, spatial: false, durationSec: 1, source: 'procedural' };
    const assets = project();
    mkdirSync(join(assets, 'audio'));
    writeFileSync(join(assets, 'audio/ui.click_1.ogg'), 'x');
    writeFileSync(join(assets, 'audio/audio-manifest.json'), JSON.stringify({ version: 1, cues: [{ ...mine, id: 'ui.hover' }, mine] }));
    const from = exportFolder();
    const refused = await syncFromStudio({ from, assets, only: 'sounds' });
    expect(refused.report).toContain('cue ui.click in audio/audio-manifest.json was made or changed by hand');
    expect(listFiles(assets)).toHaveLength(2);

    await syncFromStudio({ from, assets, only: 'sounds', force: true });
    const read = (): AudioManifest => JSON.parse(readFileSync(join(assets, 'audio/audio-manifest.json'), 'utf8')) as AudioManifest;
    expect(read().cues[0]).toEqual({ ...mine, id: 'ui.hover' });
    expect(read().cues[1]?.files).toEqual(['studio/ui.click-1.wav']);
    expect(existsSync(join(assets, 'audio/ui.click_1.ogg'))).toBe(true);

    const rows = fixture<{ key: string; variants: number }[]>('slots.json');
    rows[0]!.variants = 1;
    writeFileSync(join(from, 'slots.json'), JSON.stringify(rows));
    const r = await syncFromStudio({ from, assets, only: 'sounds' });
    expect(r.ok, r.report).toBe(true);
    expect(existsSync(join(assets, 'audio/studio/impact.flesh-2.wav'))).toBe(false);
    expect(Object.keys(readLock(assets).files)).toEqual(['audio/studio/impact.flesh-1.wav', 'audio/studio/ui.click-1.wav']);
  });

  it.each<[string, FigureOptions, string]>([
    ['centimetres', { scale: 100 }, 'looks like centimetres'],
    ['a small error of scale', { scale: 0.94 }, 'the sheet says 1.6 m'],
    ['feet above the ground', { lift: 0.05 }, 'lowest point at y = 0.050'],
    ['a figure that faces -Z', { backwards: true }, 'must be +Z'],
    ['an unknown clip', { clips: [{ name: 'idle', seconds: 2 }, { name: 'moonwalk', seconds: 1 }] }, '"moonwalk" is unknown'],
    ['two clips with one name', { clips: [{ name: 'idle', seconds: 2 }, { name: 'die', seconds: 1 }, { name: 'death', seconds: 1 }] }, 'two clips become "death"'],
    ['a VRM that may not be passed on', { meta: { allowRedistribution: false } }, 'forbids redistribution'],
  ])('refuses %s', async (_, options, text) => {
    const assets = project();
    const r = await syncFromStudio({ from: exportFolder(options), assets, only: 'husk' });
    expect(r.ok).toBe(false);
    expect(r.report).toContain(text);
    expect(listFiles(assets)).toEqual([]);
  });

  it('checks recorded hashes, silent sounds and the licence', async () => {
    const catalogue = JSON.stringify({ assets: [{ source: 'figure.glb', bytes: 5, sha256: '0'.repeat(64) }] });
    expect((await syncFromStudio({ from: exportFolder({}, { 'assets.json': catalogue }), assets: project() })).report).toContain('recorded 5');
    expect((await syncFromStudio({ from: exportFolder({}, { 'sfx_hit_light_1.wav': tone(2, 0) }), assets: project() })).report).toContain('is silent');
    expect((await syncFromStudio({ from: exportFolder({}, { 'import.json': sheetOf({}, { licence: 'user-private', origin: 'x' }) }), assets: project() })).report).toContain('user-private');
  });
});

describe('audio slots', () => {
  it('become cues of the game with the same meaning', () => {
    const cue = toCue({ key: 'sfx_hit_light', gain: 0.5, pitchSpread: 0.06, variants: 1, maxVoices: 3, cooldownMs: 24 }, 'impact.flesh', ['studio/impact.flesh-1.wav'], 0.25);
    expect(cue).toMatchObject({ category: 'impact', volumeDb: -6.02, pitchJitter: 0.06, maxConcurrent: 3, cooldownMs: 24, spatial: true, durationSec: 0.25 });
    expect(validateAudioManifest({ version: 1, cues: [cue] })).toEqual([]);
  });
  it('lead only to cues that exist', () => {
    for (const id of Object.values(SLOT_CUES)) if (id !== null) expect(() => toCue({ key: 'x', gain: 1, pitchSpread: 0, variants: 1, maxVoices: 1, cooldownMs: 0 }, id, [], 1)).not.toThrow();
  });
  it('are mixed down to one channel', () => {
    expect([...toMono({ rate: 48000, channels: 2, samples: Int16Array.of(100, 300, -50, -150) }).samples]).toEqual([200, -100]);
  });
});

describe('asset manifest', () => {
  const filled = async (): Promise<string> => { const assets = project(); await syncFromStudio({ from: exportFolder(), assets, only: 'husk' }); return assets; };

  it('finds changed, unknown and missing files', async () => {
    const assets = await filled();
    const base = checkAssets(assets).problems;
    expect(base).toContain('characters/cantor/cantor.glb: missing');
    expect(base.filter((p) => p.startsWith('characters/husk'))).toEqual([]);

    writeFileSync(join(assets, 'characters/husk/notes.txt'), 'x');
    cpSync(join(assets, 'characters/husk/husk.glb'), join(assets, 'characters/husk/husk.lod1.glb'));
    writeFileSync(join(assets, 'characters/husk/anim-events.json'), JSON.stringify({ ...good, character: 'votary' }));
    const text = checkAssets(assets).problems.join('\n');
    expect(text).toContain('characters/husk/notes.txt: unknown file');
    expect(text).toContain('characters/husk/husk.lod1.glb: not in manifest.json');
    expect(text).toContain('anim-events.json: content differs from manifest.json');
    expect(text).toContain('anim-events.json is for "votary"');
    expect(text).toContain('clip "attack2" has no entry');
    rmSync(join(assets, 'characters/husk/husk.lod1.glb'));
    rmSync(join(assets, 'characters/husk/husk.glb'));
    expect(checkAssets(assets).problems).toContain('characters/husk/husk.glb: in manifest.json, but not on disk');
  });

  it('lets no font go out without its licence', async () => {
    const assets = await filled();
    mkdirSync(join(assets, 'fonts'));
    writeFileSync(join(assets, 'fonts/viet.woff2'), 'x');
    const missing = 'fonts/OFL.txt: missing, and no font may go out without its licence';
    expect(checkAssets(assets).problems).toContain(missing);
    writeFileSync(join(assets, 'fonts/OFL.txt'), 'x');
    expect(checkAssets(assets).problems).not.toContain(missing);
  });

  it('keeps its date while nothing changes', async () => {
    const assets = await filled();
    const old = { ...buildManifest(assets).manifest, generatedAt: '2026-01-01T00:00:00.000Z' };
    writeAtomic(join(assets, 'manifest.json'), printJson(old));
    expect(buildManifest(assets).manifest.generatedAt).toBe(old.generatedAt);
  });

  it('knows the layout', () => {
    expect(classify('characters/husk/husk.lod2.glb')).toMatchObject({ id: 'husk.lod2', kind: 'character' });
    expect(classify('env/tex/stone_color.webp')).toMatchObject({ kind: 'texture' });
    expect(classify('gear/penitent/gear.json')).toMatchObject({ id: 'gear-penitent', kind: 'gear' });
    expect(classify('gear/rimebinder/mantle_frost.glb')).toMatchObject({ id: 'gear-rimebinder-mantle_frost', kind: 'gear' });
    for (const p of ['fonts/viet.woff2', 'fonts/OFL.txt']) expect(classify(p)).toMatchObject({ kind: 'font', source: 'upstream', licence: 'third-party' });
    for (const p of ['fonts/viet.ttf', 'fonts/readme.txt', 'gear/penitent/coif.webp', 'gear/coif.glb', 'characters/husk/other.glb', 'readme.md', '../env/arch.glb', 'env/arch.blend']) expect(classify(p)).toBeNull();
  });

  it('looks at the gear of both heroes', () => {
    const assets = project();
    const put = (path: string): void => cpSync(join(ASSETS_DIR, path), join(assets, path), { recursive: true });
    for (const hero of GEAR_HEROES) put(`characters/${hero}`);
    const about = (list: string[]): string[] => list.filter((p) => p.includes('gear') && !p.includes('manifest.json'));
    expect(about(checkAssets(assets).warnings)).toEqual(GEAR_HEROES.map((h) => `gear/${h}/gear.json: missing, every helm and chest looks like his body`));
    put('gear');
    expect(about(checkAssets(assets).problems)).toEqual([]);

    // One piece that did not come along, one that nobody asked for, one that is broken, and more than a player should wait for.
    rmSync(join(assets, 'gear/penitent/hauberk.glb'));
    expect(about(checkAssets(assets).warnings)).toContain('gear/penitent/hauberk.glb: missing, the game draws today\'s look');
    cpSync(join(assets, 'gear/penitent/coif.glb'), join(assets, 'gear/penitent/rags_saint.glb'));
    writeFileSync(join(assets, 'gear/rimebinder/mantle_frost.glb'), new Uint8Array(6_000_000));
    const text = about(checkAssets(assets).problems).join('\n');
    expect(text).toContain('gear/penitent/rags_saint.glb: gear.json does not name it');
    expect(text).toMatch(/gear\/rimebinder\/mantle_frost\.glb: ./);
    expect(text).toMatch(/gear: \d+\.\d\d MB of pieces and pictures of them/);
    expect(text).toContain(`the limit is ${GEAR_DOWNLOAD / 1e6} MB`);
  });

  it('asks for every kit piece and looks at its size, pivot and fire', () => {
    const slab = (min: [number, number, number], max: [number, number, number], name: string): Glb => ({
      bin: Buffer.from(Float32Array.from([...min, ...max, min[0], max[1], max[2]]).buffer),
      json: {
        asset: { version: '2.0' }, nodes: [{ name, mesh: 0, translation: [40, 0, -7] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }], bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }],
      },
    });
    const about = (id: string, r: { warnings: string[] }): string[] => r.warnings.filter((w) => w.startsWith(id));
    expect(checkKitFile('arch', slab([-2, 0, -0.3], [2, 5, 0.3], 'wall_4')).problems).not.toContain('kit piece wall_4 is missing');
    expect(checkKitFile('arch', figure()).problems).toContain('kit piece wall_4 is missing');
    expect(about('wall_4', checkKitFile('arch', slab([-2, 0, -0.3], [2, 5, 0.3], 'wall_4')))).toEqual([]);
    expect(about('wall_4', checkKitFile('arch', slab([0, 0, -0.3], [4, 5, 0.3], 'wall_4'))).join()).toContain('far from the middle');
    expect(about('wall_4', checkKitFile('arch', slab([-2, 0, -2.5], [2, 0.6, 2.5], 'wall_4'))).join()).toContain('the kit says 4 x 0.6 x 5');
    expect(about('floor_tile_a', checkKitFile('arch', slab([-1, -0.15, -1], [1, 0, 1], 'floor_tile_a')))).toEqual([]);
    expect(about('floor_tile_a', checkKitFile('arch', slab([-1, 0, -1], [1, 0.15, 1], 'floor_tile_a'))).join()).toContain('walking surface');
    expect(about('brazier', checkKitFile('props', slab([-0.35, 0, -0.35], [0.35, 1.25, 0.35], 'brazier'))).join()).toContain('will not burn');
  });

  it('names the pieces that burn as the stand-ins do', () => {
    const kit = createKit(new Map());
    const burning = (Object.keys(KIT) as KitPieceId[]).filter((id) => kit.get(id).flames.length > 0);
    kit.dispose();
    expect([...burning].sort()).toEqual([...KIT_FLAMES].sort());
  });

  it('holds no private studio model and records every import', () => {
    const lock = readLock(ASSETS_DIR);
    for (const f of listFiles(ASSETS_DIR)) expect(PRIVATE_HASHES.has(sha256(readFileSync(join(ASSETS_DIR, f)))), f).toBe(false);
    for (const [path, e] of Object.entries(lock.files)) {
      expect(['project-made', 'third-party'], path).toContain(e.licence);
      expect(licenceProblems(e, e.from.startsWith('release ')), path).toEqual([]);
    }
  });
});

describe('documents', () => {
  const doc = (name: string): string => readFileSync(join(ROOT, 'docs', name), 'utf8');
  it('list every mapped clip and sound', () => {
    const text = doc('studio-contract.md');
    for (const name of [...Object.entries(CLIP_NAMES).flat(), ...Object.entries(SLOT_CUES).flat()]) if (name !== null) expect(text).toContain(`\`${name}\``);
  });
  it('have a row for every character, clip, weapon and kit piece', async () => {
    const text = doc('blender-export-spec.md');
    for (const id of [...CHARACTERS, ...WEAPON_BASES, ...Object.keys(KIT)]) expect(text, id).toContain(`| \`${id}\` |`);
    const tables = await buildTables();
    expect(fillTables(text, tables)).toContain(tables.clips);
    // Every shape of a helm or chest that needs a file, and what lies there now.
    for (const hero of GEAR_HEROES) for (const shape of new Set(Object.values(GEAR_SHAPES[hero]))) {
      if (Object.values(DEFAULT_SHAPE[hero]).includes(shape)) continue;
      expect(text, shape).toContain(`\`gear/${hero}/${shape}.glb\``);
      expect(tables.state, shape).toContain(`| \`gear/${hero}/${shape}\` |`);
    }
    // Every blow of the tuning tables has a strike time that lies inside its clip.
    const rows = tables.clips.split('\n').filter((l) => /^\| `(?:attack|core|tactical|ultimate|special)/.test(l));
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) {
      const [start, end] = row.split('|').slice(5, 7).map((c) => Number.parseFloat(c));
      expect(start, row).toBeGreaterThan(0);
      expect(end, row).toBeGreaterThan(start!);
      expect(end, row).toBeLessThanOrEqual(1);
    }
    expect(() => fillTables('no marks', tables)).toThrow('no place');
  });
});

describe('source code', () => {
  /** Every module a file names: import and export from, dynamic import, require, new URL(..., import.meta.url). */
  const IMPORTS = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bnew\s+URL\s*\(\s*)(['"`])([^'"`\n]+)\1/g;

  it('never imports from aaa-studio or from outside the project', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    const packages = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(packages.filter((p) => /studio/i.test(p) || /studio/i.test(`${pkg.dependencies?.[p]}`))).toEqual([]);
    const bad: string[] = [];
    // Browser checks import /src/... from the dev server: that is this project.
    for (const f of ['src', 'dev', 'scripts'].flatMap((d) => listFiles(join(ROOT, d)).map((n) => `${d}/${n}`)).filter((n) => /\.(?:ts|tsx|js|mjs|css)$/.test(n))) {
      for (const [, , name = ''] of readFileSync(join(ROOT, f), 'utf8').matchAll(IMPORTS)) {
        const leaves = name.startsWith('.') ? relative(ROOT, resolve(dirname(join(ROOT, f)), name)).startsWith('..') : /^(?:\/(?!src\/)|file:)/.test(name);
        if (leaves || /aaa-studio/.test(name)) bad.push(`${f}: ${name}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
