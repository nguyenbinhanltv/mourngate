import { holdKey } from './frame';
import { gamepads } from './pads';
import './notice.css';

export interface NoticeText {
  title: string;
  text: string;
  button: string;
}

const PAD_A = 0;

/**
 * One message with one button in front of everything else. Not a panel of the interface, because it also has to work
 * before that is there and after the game has stopped. `press` gets the box, to remove it where the page goes on.
 */
export function showNotice({ title, text, button }: NoticeText, press: (box: HTMLElement) => void): void {
  // One trouble brings the next one, and the first is the cause.
  if (document.querySelector('.notice')) return;
  const box = document.createElement('dialog');
  box.className = 'notice';
  for (const [name, value] of [['role', 'alertdialog'], ['aria-labelledby', 'notice-title'], ['aria-describedby', 'notice-text'], ['closedby', 'none']] as const) box.setAttribute(name, value);
  const head = document.createElement('h2');
  head.id = 'notice-title';
  head.textContent = title;
  const body = document.createElement('p');
  body.id = 'notice-text';
  body.textContent = text;
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = button;
  b.addEventListener('click', () => press(box));
  // The game still listens to the window: Space would be an evade there and never reach the button. And the button is the
  // only place for the focus: after a Tab out of it the game would take every key, the next Tab too, and nothing led back.
  const keys = new AbortController();
  addEventListener('keydown', (e) => {
    if (!box.isConnected) return keys.abort();
    e.stopPropagation();
    holdKey(e);
    if (e.key === 'Escape' || e.key === 'Tab') e.preventDefault();
    b.focus();
  }, { capture: true, signal: keys.signal });
  box.addEventListener('mousedown', (e) => {
    if (e.target === b) return;
    e.preventDefault();
    b.focus();
  });
  box.append(head, body, b);
  document.body.append(box);
  box.showModal();
  b.focus();
  pressWithPad(box, b);
}

/** The interface reads the gamepad for its own panels only. */
function pressWithPad(box: HTMLElement, button: HTMLButtonElement): void {
  /** A press that was there before the message does not mean it. */
  let held = true;
  const look = (): void => {
    if (!box.isConnected) return;
    requestAnimationFrame(look);
    const down = gamepads().some((p) => p?.connected && p.buttons[PAD_A]?.pressed);
    if (down && !held) button.click();
    held = down;
  };
  look();
}
