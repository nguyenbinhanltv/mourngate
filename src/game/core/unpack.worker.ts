import { unpackGlb } from './packed-glb';

/** Takes [number of the job, GLB] and answers with the same number and the GLB unpacked, or the reason why not. */
const port = self as unknown as { onmessage: ((e: MessageEvent<[number, ArrayBuffer]>) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void };
port.onmessage = ({ data: [job, glb] }) => {
  try {
    const out = unpackGlb(glb);
    port.postMessage([job, out], [out]);
  } catch (e) {
    port.postMessage([job, String(e)]);
  }
};
