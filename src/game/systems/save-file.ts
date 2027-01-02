import { ClassId } from '../core/ids';
import type { Profile } from './items';
import { parseSave } from './save';

/** Stands around the profile in a file. Without it any JSON with a version would pass for a hero. */
const MARK = 'mourngate';
/** No save comes near this, with bags and reliquary full of the longest items. */
export const FILE_LIMIT = 2 * 1024 * 1024;

/** What the browser hands over: a File, or a stand-in in the tests. */
export interface FileLike {
  readonly size: number;
  text(): Promise<string>;
}
/** Why a file is refused: over the limit, no readable save inside, or a file of something else. */
export type Refusal = 'large' | 'damaged' | 'foreign';

const CLASS_NAMES: readonly string[] = Object.keys(ClassId);

/** mourngate-penitent-level-34-2027-01-02.json. `day` is YYYY-MM-DD. */
export const saveFileName = (p: Profile, day: string): string => `mourngate-${CLASS_NAMES[p.classId]!.toLowerCase()}-level-${p.level}-${day}.json`;

export const saveFileText = (p: Profile): string => JSON.stringify({ game: MARK, save: p });

type Raw = Record<string, unknown>;

/** The save inside a file, or why it stays outside. Nothing is read of a file that is too large. */
export async function readSaveFile(file: FileLike): Promise<Profile | Refusal> {
  if (file.size > FILE_LIMIT) return 'large';
  try {
    const raw = (JSON.parse(await file.text()) ?? {}) as Raw;
    const marked = raw.game === MARK;
    if (!marked && !isBareSave(raw)) return 'foreign';
    return parseSave(JSON.stringify(marked ? raw.save : raw)) ?? 'damaged';
  } catch {
    return 'damaged';
  }
}

/**
 * The bare text out of the storage of a browser, which somebody may have copied by hand. Bag, reliquary and gear beside each other, and the count of
 * the items ever found, have been in every save since the first version, and together in nothing else.
 */
function isBareSave({ inventory, stash, equipped, nextUid }: Raw): boolean {
  return Array.isArray(inventory) && Array.isArray(stash) && Array.isArray(equipped) && typeof nextUid === 'number';
}
