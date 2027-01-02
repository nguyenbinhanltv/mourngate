/*
 * The game in a frame of somebody else's page. What the game does not use of the keys and the wheel goes on to that page
 * and scrolls it: one press of an arrow, and the fight has left the window. On a site of our own nothing could scroll.
 */

/** Keys that scroll a page, and which way: right, down. */
const WAYS: Readonly<Record<string, readonly [x: number, y: number]>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], PageUp: [0, -1], PageDown: [0, 1], Home: [0, -1], End: [0, 1], ' ': [0, 1],
};

/** True when this control does something of its own with the key. */
const takes = (el: Element, key: string): boolean => el.matches('select, textarea, input:not([type=checkbox])') || (key === ' ' && el.matches('button, input, summary'));

/** True while a list of ours around `el` can still be scrolled that way. */
function gives(el: Element | null, x: number, y: number): boolean {
  for (; el; el = el.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(el);
    if (y && /auto|scroll/.test(overflowY) && (y < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return true;
    if (x && /auto|scroll/.test(overflowX) && (x < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return true;
  }
  return false;
}
const elementOf = (e: Event): Element | null => (e.target instanceof Element ? e.target : null);

function onKey(e: KeyboardEvent): void {
  const way = WAYS[e.key];
  if (!way || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const el = elementOf(e);
  if (!el || (!takes(el, e.key) && !gives(el, ...way))) e.preventDefault();
}
/** For a message that keeps every key from the window (core/notice.ts): what it does not use scrolls that page as well. */
export function holdKey(e: KeyboardEvent): void {
  if (self !== top) onKey(e);
}
function onWheel(e: WheelEvent): void {
  // With Ctrl it changes the size of the page, and that is for the player to say.
  if (!e.defaultPrevented && !e.ctrlKey && !gives(elementOf(e), e.deltaX, e.deltaY)) e.preventDefault();
}

/**
 * Keeps the page around the game still. core/input.ts leaves alone what somebody else has used, so this has to hear the keys
 * after it: call it again when the game has started, and it moves to the end of the row.
 */
export function holdPage(): void {
  if (self === top) return;
  removeEventListener('keydown', onKey);
  addEventListener('keydown', onKey);
  addEventListener('wheel', onWheel, { passive: false });
}
