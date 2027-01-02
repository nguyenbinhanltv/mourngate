import { isBuild, LOCAL } from '@/contracts/server';

/**
 * Addresses of the files below assets/, built here and nowhere else.
 *
 * The build names every file after its contents, so that it can be kept for good, and writes the table of names into
 * index.html (vite.config.ts). The page is the one file that is asked for on every visit, so it always comes with
 * the names of its own release; in a script the table would change the names of the scripts with every sound.
 * The dev server, vitest and the tsx scripts have no table: there a file has its plain name.
 */
const tag = typeof document === 'undefined' ? null : document.getElementById('asset-table');
const table = tag ? new Map(Object.entries(JSON.parse(tag.textContent!) as Record<string, string>)) : null;
const ROOT = `${import.meta.env?.BASE_URL ?? '/'}assets/`;

/** True in a build, which knows the files that exist. */
export const LISTED = table !== null;
/** What a visit downloads at most, as the build measured it. */
export const DOWNLOAD = tag?.dataset.mb ? `up to ${tag.dataset.mb} MB` : 'several dozen MB';

/** The release that this page belongs to. It stands beside the table for the same reason: another commit alone renames no script. */
export const BUILD = isBuild(tag?.dataset.build) ? tag!.dataset.build! : LOCAL;

/** Where to ask for `path`, given below assets/. Null when a build has no such file. */
export function assetUrl(path: string): string | null {
  // A whole address, as dev pages and tests give it, is none of ours.
  if (path.startsWith('/')) return path;
  const name = table ? table.get(path) : path;
  return name === undefined ? null : ROOT + name;
}
