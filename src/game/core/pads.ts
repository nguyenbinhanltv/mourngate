const NONE: readonly null[] = [];
let refused = false;

/** The gamepads that the browser shows. In a frame that may not use them the question alone is an error, so it is asked once. */
export function gamepads(): readonly (Gamepad | null)[] {
  if (refused) return NONE;
  try {
    return navigator.getGamepads?.() ?? NONE;
  } catch {
    refused = true;
    return NONE;
  }
}
