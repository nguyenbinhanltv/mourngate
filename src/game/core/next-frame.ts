/** After the next frame, or after 60 ms where nothing is drawn, as in a tab in the background. */
export const nextFrame = (): Promise<unknown> => Promise.race([new Promise(requestAnimationFrame), new Promise((r) => setTimeout(r, 60))]);

/** Nobody waits longer than `ms` for `p`: a connection may hang without failing. */
export async function patiently(p: Promise<unknown>, ms = 12_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([p, new Promise((done) => { timer = setTimeout(done, ms); })]);
  clearTimeout(timer);
}
