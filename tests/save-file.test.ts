import { describe, expect, it } from 'vitest';
import { ClassId, Rarity, type RarityT } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { generateItem } from '@/game/systems/item-gen';
import { EquipSlot, INVENTORY_SIZE, STASH_SIZE, type EquipSlotT, type Profile } from '@/game/systems/items';
import { PARAGON_SIZE, PARAGON_START, allocateParagon } from '@/game/systems/paragon';
import { PROFILE_VERSION, createProfile } from '@/game/systems/profile';
import { FILE_LIMIT, readSaveFile, saveFileName, saveFileText, type Refusal } from '@/game/systems/save-file';
import { allocateSkill } from '@/game/systems/skill-tree';
import { createStats } from '@/game/systems/stats';
import { computeStats } from '@/game/systems/stats-compute';
import { TIER_COUNT } from '@/game/systems/tiers';

const file = (text: string, size = text.length): Parameters<typeof readSaveFile>[0] => ({ size, text: () => Promise.resolve(text) });
const read = (content: unknown): Promise<Profile | Refusal> => readSaveFile(file(JSON.stringify(content)));

/** Both heroes dressed, bag and reliquary full, and a past. */
function full(): Profile {
  const p = createProfile('Ansel');
  Object.assign(p, {
    classId: ClassId.Rimebinder, level: 41, xp: 90, gold: 48_213, ash: 311, sigils: 4, relics: 0b1001101, tier: 2, tierUnlocked: 3, paragonPoints: 14, bestWave: 12, bestBossRush: 301.5, lootFilter: 1,
    history: [{ day: '2027-01-01', kind: 'dungeon', tier: 2, classId: 1, victory: true, time: 712.25, kills: 240, wave: 0, bestHit: 48_120, daily: true }],
    daily: [{ day: '2027-01-01', time: Array.from({ length: TIER_COUNT }, (_, tier) => (tier === 2 ? 712.25 : 0)) }],
    fallen: { waves: { x: 3, z: -4, yaw: 1, classId: 0, wave: 9, ash: 12 } },
  });
  p.bests.dungeon[2] = { time: 712.25, wave: 0 };
  const rng = new Rng(7);
  const make = (slot?: EquipSlotT, classId = 0): Profile['inventory'][number] => Object.assign(generateItem(rng, 1 + rng.int(0, 40), rng.int(0, 4) as RarityT, slot, 0, classId), { uid: p.nextUid++ });
  for (const classId of [0, 1]) p.equipped[classId] = Object.values(EquipSlot).map((slot) => make(slot, classId));
  for (let i = 0; i < INVENTORY_SIZE; i++) p.inventory[i] = make(undefined, i % 2);
  for (let i = 0; i < STASH_SIZE; i++) p.stash[i] = make(undefined, i % 2);
  p.inventory[3]!.locked = true;
  p.stash[1]!.rarity = Rarity.Unique;
  for (const id of ['basic', 'basic', 'splitShards']) expect(allocateSkill(p, id), id).toBe(true);
  expect(allocateParagon(p, PARAGON_START - PARAGON_SIZE)).toBe(true);
  Object.assign(p.settings, { shake: 0.3, quality: 'low', keys: { guard: 'Digit1' } });
  return p;
}

describe('a saved game in a file', () => {
  it('comes back exactly as it went, and far below the limit', async () => {
    const p = full();
    const text = saveFileText(p);
    expect(await readSaveFile(file(text))).toEqual(p);
    expect(text.length).toBeLessThan(FILE_LIMIT / 10);
  });

  it('is called after the hero and the day', () => {
    const p = full();
    expect(saveFileName(p, '2027-01-02')).toBe('mourngate-rimebinder-level-41-2027-01-02.json');
    expect(saveFileName(createProfile(), '2026-12-31')).toBe('mourngate-penitent-level-1-2026-12-31.json');
  });

  it('reads the bare text of a save of every version', async () => {
    const p = full();
    expect(await read(p)).toEqual(p);
    const first = { ...p, version: 1, equipped: p.equipped[p.classId], skills: p.skills[p.classId], paragon: p.paragon[p.classId] };
    expect(await read(first)).toMatchObject({ version: PROFILE_VERSION, level: 41, gold: 48_213 });
  });

  it('reads the file of a newer game as far as it understands it', async () => {
    const p = full();
    const newer = { ...p, version: PROFILE_VERSION + 1, stables: ['a grey one'] };
    expect(await read({ game: 'mourngate', edition: 9, save: newer })).toEqual(p);
  });

  it('refuses the files of others, however much they look like a save', async () => {
    const { inventory, stash, equipped, nextUid, ...rest } = full();
    for (const other of [
      null, 42, 'mourngate', [], {}, { version: 3 }, { version: 3, level: 12, name: 'Ansel', settings: {} }, { game: 'another', save: full() }, { save: full() },
      rest, { ...rest, stash, equipped, nextUid }, { ...rest, inventory, equipped, nextUid }, { ...rest, inventory, stash, nextUid }, { ...rest, inventory, stash, equipped },
      { ...rest, inventory: {}, stash: {}, equipped: {}, nextUid },
    ]) expect(await read(other), JSON.stringify(other).slice(0, 80)).toBe('foreign');
  });

  it('makes no hero of infinite life or damage out of numbers that somebody has written in', async () => {
    const p = full();
    for (const it of p.equipped[p.classId]!) {
      it!.implicit = 1e308;
      for (const a of it!.affixes) a.value = 1e308;
    }
    const back = await read({ game: 'mourngate', save: p });
    if (typeof back === 'string') throw new Error(back);
    const stats = createStats();
    computeStats(back, stats);
    for (const [name, v] of Object.entries(stats)) if (typeof v === 'number') expect(Number.isFinite(v), `${name}: ${v}`).toBe(true);
  });

  it('refuses what is torn or empty', async () => {
    const text = saveFileText(full());
    for (const torn of ['', text.slice(0, 900), `${text}}`, '\u0000\u0001PNG']) expect(await readSaveFile(file(torn))).toBe('damaged');
    for (const save of [undefined, null, 'hero', [], {}, { version: 'x' }, { version: 0 }, { version: 2.5 }]) expect(await read({ game: 'mourngate', save }), JSON.stringify(save)).toBe('damaged');
    expect(await read({ ...full(), version: 0 })).toBe('damaged');
    expect(await readSaveFile({ size: 10, text: () => Promise.reject(new Error('gone')) })).toBe('damaged');
  });

  it('does not open what is too large', async () => {
    let opened = 0;
    const text = (): Promise<string> => { opened++; return Promise.resolve(saveFileText(full())); };
    expect(await readSaveFile({ size: FILE_LIMIT + 1, text })).toBe('large');
    expect(opened).toBe(0);
    expect(typeof await readSaveFile({ size: FILE_LIMIT, text })).toBe('object');
  });
});
