import { assetUrl, LISTED } from './asset-url';

/** A file that the build has, but that did not arrive. */
export class LostFile extends Error {
  constructor(path: string, why: unknown) {
    super(`${path} did not arrive: ${String(why)}`);
    this.name = 'LostFile';
  }
}

/** Milliseconds before the second request; every further pause is four times as long. */
const PAUSE = 500;
const GLB_MAGIC = 0x46546c67;
const GZIP_MAGIC = 0x8b1f;

/**
 * Asks for a file up to `tries` times. `read` gives null for contents that are not the file, because servers answer with
 * a page of their own: the dev server for a missing file, a hotel network for everything.
 * Null when there is no such file. A build knows better, so there a file that stays away throws LostFile.
 */
export async function readAsset<T>(path: string, read: (r: Response) => Promise<T | null>, tries = 3): Promise<T | null> {
  const url = assetUrl(path);
  if (url === null) return null;
  for (let turn = 1; ; turn++) {
    let why: unknown = 'not the file, or only a part of it';
    let gone = false;
    try {
      // What the browser keeps under this address may be the bad answer of the first try.
      const r = await fetch(url, turn > 1 ? { cache: 'reload' } : undefined);
      const file = r.ok ? await read(r) : null;
      if (file !== null) return file;
      if (!r.ok) why = `HTTP ${r.status}`;
      gone = r.status === 404;
    } catch (e) {
      why = e;
    }
    if (!LISTED) return null;
    if (gone || turn >= tries) throw new LostFile(path, why);
    await new Promise((done) => setTimeout(done, PAUSE * 4 ** (turn - 1)));
  }
}

/**
 * The bytes of a GLB. Its header says how long it is, so a file that was cut off does not pass. In the build for a portal
 * that counts bytes the file itself is compressed, and its server may have opened it on the way or not.
 */
export async function glbBytes(r: Response): Promise<ArrayBuffer | null> {
  let b = await r.arrayBuffer();
  if (b.byteLength > 20 && new DataView(b).getUint16(0, true) === GZIP_MAGIC) b = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if (b.byteLength <= 20) return null;
  const head = new DataView(b);
  return head.getUint32(0, true) === GLB_MAGIC && head.getUint32(8, true) <= b.byteLength ? b : null;
}
export const json = (r: Response): Promise<unknown> => r.json();
export const picture = async (r: Response): Promise<Blob | null> => (r.headers.get('content-type')?.startsWith('image/') ? r.blob() : null);
