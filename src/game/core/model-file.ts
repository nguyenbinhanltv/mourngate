import { glbBytes, readAsset } from './asset-file';
import { LISTED } from './asset-url';
import { unpackGlb } from './packed-glb';

type Waiting = [done: (glb: ArrayBuffer) => void, fail: (why: unknown) => void];
const waiting = new Map<number, Waiting>();
let worker: Worker | null | undefined;
let jobs = 0;

/** Without a worker, as in a browser that refuses it, the main thread does the work: 10 to 40 ms per file. */
function dismiss(why: unknown): void {
  worker?.terminate();
  worker = null;
  for (const [, fail] of waiting.values()) fail(why);
  waiting.clear();
}
function hire(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = (e) => dismiss(e.message);
    worker.onmessage = ({ data: [job, out] }: MessageEvent<[number, ArrayBuffer | string]>) => {
      const [done, fail] = waiting.get(job)!;
      waiting.delete(job);
      if (typeof out === 'string') fail(out);
      else done(out);
    };
  } catch {
    worker = null;
  }
  return worker;
}

/** The bytes of a model, ready for any GLB reader. Null when there is no such file; see readAsset. */
export async function readModel(path: string): Promise<ArrayBuffer | null> {
  const glb = await readAsset(path, glbBytes);
  // Only a build packs them (vite.config.ts).
  if (!glb || !LISTED) return glb;
  const w = hire();
  if (!w) return unpackGlb(glb);
  return new Promise<ArrayBuffer>((...ends) => {
    waiting.set(++jobs, ends);
    w.postMessage([jobs, glb]);
  }).catch(() => unpackGlb(glb));
}
