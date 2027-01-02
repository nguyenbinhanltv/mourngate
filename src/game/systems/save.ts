import { HISTORY_SIZE, type RunRecord } from '../api';
import { readButtons, readKeys, readMouse, walkable } from '../core/keys';
import { PRINTS } from '../core/pad-print';
import { clamp, clamp01 } from '../core/math';
import { Rarity, type RarityT } from '../core/ids';
import { DAILY, FALLEN } from '../sim/tuning';
import { CRAFT } from './crafting';
import { isDay, type DailyBest } from './daily';
import { affixOf, baseOf } from './item-gen';
import { POWERS } from './items-powers';
import { EQUIP_SLOT_COUNT, INVENTORY_SIZE, STASH_SIZE, type Item, type ItemAffix, type Profile, type StatId } from './items';
import { validateParagon } from './paragon';
import { CLASS_COUNT, PROFILE_VERSION, RUN_KINDS, canEquip, createProfile, newcomer } from './profile';
import { totalSkillPoints, validateSkills } from './skill-tree';
import { LEVEL_CAP, xpForLevel } from './stats-compute';
import { readStrength } from './strength';
import { TIER_COUNT } from './tiers';

/** The part of the Web Storage API the save needs. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SAVE_KEY = 'mourngate.save';
/** Last save that loaded cleanly, renewed once per session. */
export const BACKUP_KEY = 'mourngate.save.backup';
/** A save that could not be read, kept for rescue. */
export const BROKEN_KEY = 'mourngate.save.broken';

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/** MIGRATIONS[v] turns a version v save into v + 1. */
const MIGRATIONS: Readonly<Record<number, (raw: Raw) => Raw>> = {
  /** Version 1 knew one build per hero; from version 2 on gear, skills and paragon are kept per class. */
  1: (raw) => {
    const classId = raw.classId === 1 ? 1 : 0;
    const perClass = (value: unknown, empty: () => unknown): unknown[] =>
      Array.from({ length: CLASS_COUNT }, (_, c) => (c === classId ? value : empty()));
    return {
      ...raw,
      equipped: perClass(raw.equipped, () => []),
      skills: perClass(raw.skills, () => ({})),
      paragon: perClass(raw.paragon, () => []),
    };
  },
  /** From version 3 on every tier has its own bests. Older ones do not say where they were reached: they hold on the first tier for sure. */
  2: (raw) => ({ ...raw, bests: { bossrush: [{ time: raw.bestBossRush }], waves: [{ wave: raw.bestWave }] } }),
};

const num = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : fallback;
const int = (v: unknown, fallback: number, min: number, max: number): number => Math.floor(num(v, fallback, min, max));
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The most of gold, and of each number of an item. No item comes near it, but a file changed by hand could make life and damage infinite, and then the hero neither lives nor dies. */
const MAX_AMOUNT = 1e12;
const MAX_ILVL = 200;

function readAffixes(v: unknown): ItemAffix[] {
  const out: ItemAffix[] = [];
  for (const a of list(v)) {
    if (!isRaw(a) || typeof a.stat !== 'string' || typeof a.value !== 'number' || !Number.isFinite(a.value)) continue;
    const stat = a.stat as StatId;
    if (!affixOf(stat) || out.some((o) => o.stat === stat)) continue;
    const affix: ItemAffix = { stat, value: clamp(a.value, -MAX_AMOUNT, MAX_AMOUNT), roll: clamp01(num(a.roll, 0, 0, 1)) };
    if (a.rerolled === true) affix.rerolled = true;
    out.push(affix);
  }
  return out;
}

/** Null for anything that is not a usable item: one broken item must not cost the whole save. */
function readItem(v: unknown): Item | null {
  if (!isRaw(v) || typeof v.base !== 'string') return null;
  const b = baseOf(v.base);
  if (!b || typeof v.implicit !== 'number' || !Number.isFinite(v.implicit)) return null;
  const it: Item = {
    uid: int(v.uid, 0, 0, Number.MAX_SAFE_INTEGER),
    slot: b.slot,
    rarity: int(v.rarity, Rarity.Common, Rarity.Common, Rarity.Unique) as RarityT,
    base: b.id,
    name: typeof v.name === 'string' && v.name !== '' ? v.name : b.name,
    ilvl: int(v.ilvl, 1, 1, MAX_ILVL),
    implicit: clamp(v.implicit, 0, MAX_AMOUNT),
    affixes: readAffixes(v.affixes),
    power: int(v.power, -1, -1, POWERS.length - 1),
    upgraded: int(v.upgraded, 0, 0, CRAFT.maxUpgrade),
  };
  if (typeof v.locked === 'boolean') it.locked = v.locked;
  if (typeof v.isNew === 'boolean') it.isNew = v.isNew;
  return it;
}

const readItems = (v: unknown, size: number): (Item | null)[] => {
  const raw = list(v);
  return Array.from({ length: size }, (_, i) => readItem(raw[i]));
};

function readRanks(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isRaw(v)) for (const [id, rank] of Object.entries(v)) if (typeof rank === 'number') out[id] = rank;
  return out;
}

function readHistory(v: unknown): RunRecord[] {
  const out: RunRecord[] = [];
  for (const r of list(v)) {
    if (out.length === HISTORY_SIZE) break;
    const kind = isRaw(r) ? RUN_KINDS.find((k) => k === r.kind) : undefined;
    if (!isRaw(r) || !kind || !isDay(r.day)) continue;
    out.push({
      day: r.day, kind, tier: int(r.tier, 0, 0, TIER_COUNT - 1), classId: int(r.classId, 0, 0, CLASS_COUNT - 1), victory: bool(r.victory, false),
      time: num(r.time, 0, 0, MAX_AMOUNT), kills: int(r.kills, 0, 0, MAX_AMOUNT), wave: int(r.wave, 0, 0, MAX_AMOUNT), bestHit: num(r.bestHit, 0, 0, MAX_AMOUNT),
      daily: bool(r.daily, false),
    });
  }
  return out;
}

function readDaily(v: unknown): DailyBest[] {
  const out: DailyBest[] = [];
  for (const d of list(v)) {
    if (out.length === DAILY.remembered) break;
    if (!isRaw(d) || !isDay(d.day) || out.some((o) => o.day === d.day)) continue;
    const time = list(d.time);
    out.push({ day: d.day, time: Array.from({ length: TIER_COUNT }, (_, tier) => num(time[tier], 0, 0, MAX_AMOUNT)) });
  }
  return out;
}

/** Places lie within a kilometre of the origin; sim/fallen.ts looks for the nearest free ground. */
const FAR = 1000;
function readFallen(v: unknown): Profile['fallen'] {
  const out: Profile['fallen'] = {};
  for (const kind of RUN_KINDS) {
    const f = isRaw(v) ? v[kind] : undefined;
    if (!isRaw(f) || typeof f.x !== 'number' || typeof f.z !== 'number') continue;
    out[kind] = {
      x: num(f.x, 0, -FAR, FAR), z: num(f.z, 0, -FAR, FAR), yaw: num(f.yaw, 0, -Math.PI, Math.PI), classId: int(f.classId, 0, 0, CLASS_COUNT - 1),
      wave: int(f.wave, 1, 1, MAX_AMOUNT), ash: int(f.ash, 0, 0, FALLEN.ash),
    };
  }
  return out;
}

/** Builds a legal profile from untrusted data. Every field falls back to the fresh profile on its own. */
function readProfile(raw: Raw): Profile {
  const p = createProfile();
  p.name = typeof raw.name === 'string' && raw.name !== '' ? raw.name : p.name;
  p.classId = int(raw.classId, p.classId, 0, CLASS_COUNT - 1);
  p.level = int(raw.level, 1, 1, LEVEL_CAP);
  p.xp = num(raw.xp, 0, 0, xpForLevel(p.level) - 1);
  p.gold = int(raw.gold, 0, 0, MAX_AMOUNT);
  p.ash = int(raw.ash, 0, 0, MAX_AMOUNT);
  p.sigils = int(raw.sigils, 0, 0, MAX_AMOUNT);
  // Bits of powers that this version does not know are dropped.
  p.relics = int(raw.relics, 0, 0, Number.MAX_SAFE_INTEGER) % 2 ** POWERS.length;
  p.paragonPoints = int(raw.paragonPoints, 0, 0, MAX_AMOUNT);
  p.tierUnlocked = int(raw.tierUnlocked, 0, 0, TIER_COUNT - 1);
  p.tier = int(raw.tier, 0, 0, p.tierUnlocked);
  p.bestWave = int(raw.bestWave, 0, 0, MAX_AMOUNT);
  p.bestBossRush = num(raw.bestBossRush, 0, 0, MAX_AMOUNT);
  p.lootFilter = int(raw.lootFilter, p.lootFilter, Rarity.Common, Rarity.Legendary);
  p.inventory = readItems(raw.inventory, INVENTORY_SIZE);
  p.stash = readItems(raw.stash, STASH_SIZE);

  for (let c = 0; c < CLASS_COUNT; c++) {
    const gear = list(list(raw.equipped)[c]);
    if (Array.isArray(raw.equipped)) {
      p.equipped[c] = Array.from({ length: EQUIP_SLOT_COUNT }, (_, slot) => {
        const it = readItem(gear[slot]);
        return it && it.slot === slot && canEquip(c, it) ? it : null;
      });
    }
    const ranks = readRanks(list(raw.skills)[c]);
    p.skills[c] = validateSkills(ranks, c, totalSkillPoints(p)) ? ranks : {};
    const cells = list(list(raw.paragon)[c]).filter((id): id is number => typeof id === 'number');
    p.paragon[c] = validateParagon(cells, c, p.paragonPoints) ? cells : [];
  }

  const s = isRaw(raw.settings) ? raw.settings : {};
  const d = p.settings;
  p.settings = {
    master: num(s.master, d.master, 0, 1), sfx: num(s.sfx, d.sfx, 0, 1), music: num(s.music, d.music, 0, 1), ambience: num(s.ambience, d.ambience, 0, 1),
    muted: bool(s.muted, d.muted), shake: num(s.shake, d.shake, 0, 1),
    quality: s.quality === 'low' || s.quality === 'medium' || s.quality === 'high' ? s.quality : 'auto',
    wasd: bool(s.wasd, d.wasd), damageNumbers: bool(s.damageNumbers, d.damageNumbers),
    numberScale: num(s.numberScale, d.numberScale, 0.7, 1.6), warnings: s.warnings === 'clear' ? 'clear' : 'ember', flashes: num(s.flashes, d.flashes, 0.15, 1), keys: readKeys(s.keys),
    mouse: walkable(readMouse(s.mouse), bool(s.wasd, d.wasd)), pad: readButtons(s.pad),
    padPrint: PRINTS.find((p) => p === s.padPrint) ?? 'auto',
    attackStays: bool(s.attackStays, d.attackStays), namesStay: bool(s.namesStay, d.namesStay), blood: bool(s.blood, d.blood),
    gameSpeed: num(s.gameSpeed, d.gameSpeed, 0.7, 1), damageTaken: num(s.damageTaken, d.damageTaken, 0.4, 1), selfPotion: bool(s.selfPotion, d.selfPotion), aimLeans: bool(s.aimLeans, d.aimLeans),
    count: bool(s.count, d.count),
  };
  const bests = isRaw(raw.bests) ? raw.bests : {};
  for (const kind of RUN_KINDS) {
    list(bests[kind]).slice(0, TIER_COUNT).forEach((b, tier) => {
      if (isRaw(b)) p.bests[kind][tier] = { time: num(b.time, 0, 0, MAX_AMOUNT), wave: int(b.wave, 0, 0, MAX_AMOUNT) };
    });
  }
  p.history = readHistory(raw.history);
  p.daily = readDaily(raw.daily);
  p.fallen = readFallen(raw.fallen);
  p.strength = readStrength(raw.strength, p.level > 1 || p.history.length > 0);
  p.visits = int(raw.visits, 0, 0, 2);
  renumber(p, int(raw.nextUid, 1, 1, Number.MAX_SAFE_INTEGER));
  return p;
}

/** Uids must be unique and below nextUid, whatever the file says. */
function renumber(p: Profile, nextUid: number): void {
  const seen = new Set<number>();
  const clashes: Item[] = [];
  let top = nextUid;
  for (const it of [...p.equipped.flat(), ...p.inventory, ...p.stash]) {
    if (!it) continue;
    if (it.uid < 1 || seen.has(it.uid)) clashes.push(it);
    else seen.add(it.uid);
    top = Math.max(top, it.uid + 1);
  }
  for (const it of clashes) it.uid = top++;
  p.nextUid = top;
}

/** Null when the text is not a save at all. Saves of a newer version are read as far as the fields still match. */
export function parseSave(text: string): Profile | null {
  try {
    let raw: unknown = JSON.parse(text);
    if (!isRaw(raw) || typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return null;
    for (let v = raw.version; v < PROFILE_VERSION; v++) raw = MIGRATIONS[v]!(raw as Raw);
    return readProfile(raw as Raw);
  } catch {
    return null;
  }
}

export interface SaveStore {
  /** Always returns a playable profile. */
  load(): Profile;
  /** False when only the copy in memory could be updated. */
  save(p: Profile): boolean;
  clear(): void;
}

/** `storage` null = nothing persists beyond this store. */
export function createSaveStore(storage: StorageLike | null): SaveStore {
  /** Newest save the storage refused; it wins over the older one that is still there. */
  let unsaved: string | null = null;

  const read = (key: string): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key: string, text: string): boolean => {
    if (!storage) return false;
    try {
      storage.setItem(key, text);
      return true;
    } catch {
      return false;
    }
  };

  return {
    load() {
      const pending = unsaved === null ? null : parseSave(unsaved);
      if (pending) return pending;
      const text = read(SAVE_KEY);
      const main = text === null ? null : parseSave(text);
      if (main) {
        write(BACKUP_KEY, text!);
        return main;
      }
      if (text !== null) write(BROKEN_KEY, text);
      const backup = read(BACKUP_KEY);
      if (text === null && backup === null) return newcomer();
      // Whoever had a save that cannot be read has lost enough: he keeps his skills.
      return (backup === null ? null : parseSave(backup)) ?? createProfile();
    },
    save(p) {
      const text = JSON.stringify(p);
      const stored = write(SAVE_KEY, text);
      unsaved = stored ? null : text;
      return stored;
    },
    clear() {
      unsaved = null;
      for (const key of [SAVE_KEY, BACKUP_KEY, BROKEN_KEY]) {
        try {
          storage?.removeItem(key);
        } catch {
          // A storage that refuses to delete also refused to save.
        }
      }
    },
  };
}

/** Reading the property alone can throw when the browser blocks site data. */
function browserStorage(): StorageLike | null {
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}
/** False where the browser lets this page keep nothing, as it may in a frame: then a hero lives as long as the page does. */
export function keepsSaves(): boolean {
  const probe = `${SAVE_KEY}.probe`;
  try {
    const storage = browserStorage()!;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}
let browserStore: SaveStore | null = null;
const store = (): SaveStore => (browserStore ??= createSaveStore(browserStorage()));

export const loadProfile = (): Profile => store().load();
export const saveProfile = (p: Profile): boolean => store().save(p);
export const clearSave = (): void => store().clear();
