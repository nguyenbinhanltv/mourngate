import { useEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { ClassId, Slot, type RarityT } from '../../core/ids';
import type { PanelId } from '../../api';
import { buttonFor, handName, PAD_BUTTONS, type Action } from '../../core/keys';
import { printOn, readPad, shapeOf, toneOf } from '../../core/pad-print';
import { RESOURCE_NAMES } from '../globes';
import { useGame } from '../use-game';
import { Glyph, type GlyphName } from './art';

export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');
export const int = (v: number): string => Math.round(v).toLocaleString('en-US');
export const pct = (v: number, digits = 1): string => `${(v * 100).toFixed(digits).replace(/\.0+$/, '')}%`;
export const signed = (v: number, text: string): string => `${v < 0 ? '−' : '+'}${text}`;
export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const rarityClass = (r: RarityT): string => `r${r}`;

/** Cues for things the UI does on its own; item commands play theirs inside GameApi. */
export const CUE = { open: 'ui.open', close: 'ui.close', click: 'ui.click', select: 'ui.hover', denied: 'ui.denied' } as const;

export interface ClassText { id: number; name: string; weapon: string; line: string; resource: string }
export const CLASSES: readonly ClassText[] = [
  { id: ClassId.Penitent, name: 'Penitent', weapon: 'Greatsword and ember', line: 'Walks into the crowd and makes it kneel. Heavy blows, chains and holy ground.', resource: RESOURCE_NAMES[ClassId.Penitent] },
  { id: ClassId.Rimebinder, name: 'Rimebinder', weapon: 'Bone staff and frost', line: 'Freezes the dead where they stand and breaks them from afar.', resource: RESOURCE_NAMES[ClassId.Rimebinder] },
];

/** What the key of an action-bar slot does in core/keys.ts. */
export const SLOT_KEYS: Readonly<Record<number, Action>> = {
  [Slot.Basic]: 'basic', [Slot.Core]: 'core', [Slot.Tactical]: 'tactical', [Slot.Guard]: 'guard', [Slot.Ultimate]: 'ultimate', [Slot.Swap]: 'swap', [Slot.Evade]: 'evade', [Slot.Potion]: 'potion',
};
/** What stands on the key of an action, or on its button while he plays with the gamepad. Without a key it is the button of the mouse, '' without any. */
export const useKeyName = (): ((action: Action) => string) => {
  const { onPad, print, profile: { settings: { keys, mouse, pad } } } = useGame();
  return (action) => (onPad ? printOn(buttonFor(pad, action), print) : handName(keys, mouse, action));
};

// ------------------------------------------------------------------ escape stack

const escapes: (() => void)[] = [];
/** While `handler` is set, Esc (or the pad's B) runs it instead of closing the panel. The newest one wins. */
export function useEscape(handler: (() => void) | null): void {
  const latest = useRef(handler);
  useEffect(() => { latest.current = handler; });
  const active = handler !== null;
  useEffect(() => {
    if (!active) return;
    const run = (): void => latest.current?.();
    escapes.push(run);
    return () => void escapes.splice(escapes.indexOf(run), 1);
  }, [active]);
}
export function runEscape(): boolean {
  const top = escapes.at(-1);
  top?.();
  return top !== undefined;
}

// ------------------------------------------------------------------ focus

export type Direction = 'left' | 'right' | 'up' | 'down';
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select, textarea, a[href], [tabindex]:not([data-scope])';
const visible = (el: Element): boolean => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
/** Focus that came by key or gamepad, not by a click: it shows its ring and its tooltip. */
export const keyFocus = (el: Element): boolean => el.matches(':focus-visible, [data-pad] :focus');

/** Where the last focused control stood. If it vanishes, the next move starts from here. */
let trace: DOMRect | null = null;

/** A focused text region scrolls first, and lets the focus go on at its end. */
function scrollText(el: Element, ay: number): boolean {
  if (!ay || el.scrollHeight <= el.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowY)) return false;
  const top = el.scrollTop;
  el.scrollTop += ay * el.clientHeight * 0.35;
  return Math.abs(el.scrollTop - top) >= 1;
}

/** Moves focus to the nearest control in a direction; shared by the arrow keys and the gamepad. */
export function moveFocus(root: HTMLElement, dir: Direction): void {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
  const here = all.includes(document.activeElement as HTMLElement) ? document.activeElement! : null;
  const from = here?.getBoundingClientRect() ?? trace;
  if (!from) return void all[0]?.focus();
  const ax = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
  const ay = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
  if (here && scrollText(here, ay)) return;
  // Sideways the other buttons of its own row come first: the middle of the wide row above can be nearer than the next of them.
  const row = ax ? here?.closest('.row') : null;
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const el of all) {
    if (el === document.activeElement) continue;
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - (from.left + from.width / 2);
    const dy = r.top + r.height / 2 - (from.top + from.height / 2);
    const along = dx * ax + dy * ay;
    if (along < 4) continue;
    // Overlap across the direction counts as straight ahead, so wide rows and small buttons mix well.
    const across = ax ? Math.max(0, Math.max(r.top, from.top) - Math.min(r.bottom, from.bottom)) : Math.max(0, Math.max(r.left, from.left) - Math.min(r.right, from.right));
    const s = along + across * 3 + Math.abs(ax ? dy : dx) * 0.2 + (row && !row.contains(el) ? 1e5 : 0);
    if (s < score) { score = s; best = el; }
  }
  (best ?? (here ? null : all[0]))?.focus();
}

export const ARROWS: Readonly<Record<string, Direction>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** The innermost open dialog. */
export const topScope = (root: HTMLElement): HTMLElement => [...root.querySelectorAll<HTMLElement>('[data-scope]')].at(-1) ?? root;

/**
 * A control that vanishes or is switched off while it has the focus would leave the keyboard with nothing. The dialog
 * takes the focus then, not a neighbour: the next Enter must not press something else.
 */
export function useFocusKeeper(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const box = root.current!;
    let last: HTMLElement | null = null;
    const onFocus = (e: FocusEvent): void => {
      last = e.target as HTMLElement;
      if (!last.hasAttribute('data-scope')) trace = last.getBoundingClientRect();
    };
    const watch = new MutationObserver(() => {
      if (!last || (last.isConnected && !last.matches(':disabled') && visible(last))) return;
      const scope = topScope(box);
      const now = document.activeElement;
      last = null;
      if (scope !== box && (now === null || !scope.contains(now) || now.matches(':disabled'))) scope.focus({ preventScroll: true });
    });
    box.addEventListener('focusin', onFocus);
    watch.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
    return () => {
      watch.disconnect();
      box.removeEventListener('focusin', onFocus);
    };
  }, [root]);
}

/** Tab order with wrap-around. */
export function nextFocus(root: HTMLElement, back: boolean): void {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && visible(el));
  const at = all.indexOf(document.activeElement as HTMLElement);
  all[(at + (back ? (at < 0 ? 0 : -1) : 1) + all.length) % all.length]?.focus();
}

/** Milliseconds in which a screen that the game opens by itself takes no answer. Its buttons fade in meanwhile (ui.css). */
const STARTLE = 900;
/**
 * Space, A and the left button are also evade and attack. A press that was meant for the fight must not answer a
 * screen nobody expected: neither one in its first moments, nor a key that has been down since before.
 */
function holdBack(root: HTMLElement): () => void {
  const opened = performance.now();
  const early = (): boolean => performance.now() - opened < STARTLE;
  const swallow = (e: Event): void => {
    e.preventDefault();
    e.stopPropagation();
  };
  const onKey = (e: KeyboardEvent): void => { if ((e.key === ' ' || e.key === 'Enter') && (e.repeat || early())) swallow(e); };
  const onClick = (e: MouseEvent): void => { if (early()) swallow(e); };
  root.addEventListener('keydown', onKey, true);
  root.addEventListener('click', onClick, true);
  return () => {
    root.removeEventListener('keydown', onKey, true);
    root.removeEventListener('click', onClick, true);
  };
}

/**
 * Focus lives inside the returned element: first control on mount, Tab wraps around, arrows move, the old focus comes
 * back. `sudden`: the game opened this, not the player.
 */
export function useFocusScope<T extends HTMLElement>(sudden = false): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => (sudden ? holdBack(ref.current!) : undefined), [sudden]);
  useEffect(() => {
    const root = ref.current!;
    const before = document.activeElement;
    trace = null;
    (root.querySelector<HTMLElement>('[data-autofocus]') ?? root).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent): void => {
      const dir = ARROWS[e.key];
      const range = e.target instanceof HTMLInputElement && e.target.type === 'range';
      const own = (e.target as Element).closest('[data-own-arrows]') !== null;
      if (dir && (own || (range && (dir === 'left' || dir === 'right')))) return;
      if ((e.key === ' ' || e.key === 'Enter') && e.target !== root) return e.stopPropagation();
      if (dir) moveFocus(root, dir);
      else if (e.key === 'Tab') nextFocus(root, e.shiftKey);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    root.addEventListener('keydown', onKey);
    return () => {
      root.removeEventListener('keydown', onKey);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}

// ------------------------------------------------------------------ controls

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> { kind?: 'iron' | 'blood'; glyph?: GlyphName }
/** A disabled one keeps the focus and only refuses, so that keyboard and gamepad never lose their place. */
export function Btn({ kind = 'iron', glyph, className, children, onClick, disabled = false, type = 'button', ...rest }: BtnProps): ReactNode {
  const game = useGame();
  return (
    <button
      {...rest} type={type} aria-disabled={disabled || undefined} className={cx('btn', `btn-${kind}`, className)}
      onClick={(e) => { game.playUi(disabled ? CUE.denied : CUE.click); if (!disabled) onClick?.(e); }}
    >
      {glyph && <Glyph name={glyph} />}{children && <span>{children}</span>}
    </button>
  );
}

export function CloseBtn({ onClose }: { onClose: () => void }): ReactNode {
  return <button type="button" className="close" aria-label="Close" onClick={onClose}><Glyph name="close" /></button>;
}

export const Key = ({ children }: { children: ReactNode }): ReactNode => <kbd className="key">{children}</kbd>;
/** What is printed on a button: letters, or a sign with its name for a screen reader. */
export function PadSign({ label }: { label: string }): ReactNode {
  const shape = shapeOf(label);
  return shape ? <><svg className="pad-sign" viewBox="0 0 24 24" aria-hidden="true"><path d={shape} /></svg><span className="sr">{label}</span></> : label;
}
const PadCap = ({ label }: { label: string }): ReactNode => <kbd className="pad" style={{ color: toneOf(label, useGame().print) }}><PadSign label={label} /></kbd>;
/** A button of the gamepad under its name in core/keys.ts, as it is printed on the one in his hands. */
export const PadKey = ({ name }: { name: string }): ReactNode => <PadCap label={printOn(name, useGame().print)} />;
/** What useKeyName says, as the cap of what he has in his hands. */
export const Cap = ({ name }: { name: string }): ReactNode => (useGame().onPad ? <PadCap label={name} /> : <Key>{name}</Key>);

export interface TabDef<T extends string> { id: T; label: string; glyph?: GlyphName; badge?: boolean; action?: Action }
/** Tab row. With glyphs only the picture shows and the label becomes its name. */
export function Tabs<T extends string>({ tabs, active, onSelect, label, className }: { tabs: readonly TabDef<T>[]; active: T; onSelect: (id: T) => void; label: string; className?: string }): ReactNode {
  const game = useGame();
  const keyOf = useKeyName();
  const named = (t: TabDef<T>): string => { const key = t.action && keyOf(t.action); return key ? `${t.label} (${key})` : t.label; };
  return (
    <div className={cx('tabs', className)} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id} type="button" role="tab" aria-selected={t.id === active} aria-label={t.glyph ? t.label : undefined} title={t.glyph ? named(t) : undefined}
          className={cx('tab', t.glyph && 'tab-glyph')} onClick={() => { if (t.id === active) return; game.playUi(CUE.click); onSelect(t.id); }}
        >
          {t.glyph ? <Glyph name={t.glyph} /> : t.label}
          {t.badge && <i className="badge" aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** Values are shares; the player sees per cent. */
export function Slider({ label, value, onChange, disabled, min = 0, max = 1, hint }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean; min?: number; max?: number; hint?: string }): ReactNode {
  return (
    <label className={cx('row slider', disabled && 'off')}>
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="range" min={min * 100} max={max * 100} step={5} value={Math.round(value * 100)} disabled={disabled} style={{ '--at': (value - min) / (max - min) } as CSSProperties} onChange={(e) => onChange(Number(e.target.value) / 100)} />
      <output>{Math.round(value * 100)}</output>
    </label>
  );
}
export function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }): ReactNode {
  const game = useGame();
  return (
    <button type="button" role="switch" aria-checked={value} className="row toggle" onClick={() => { game.playUi(CUE.click); onChange(!value); }}>
      <span>{label}{hint && <small>{hint}</small>}</span><i aria-hidden="true">{value && <Glyph name="check" />}</i>
    </button>
  );
}
export function Choice<T extends string | number>({ label, value, options, onChange, hint }: { label: string; value: T; options: readonly (readonly [T, ReactNode])[]; onChange: (v: T) => void; hint?: string }): ReactNode {
  const game = useGame();
  return (
    <div className="row choice" role="radiogroup" aria-label={label}>
      <span>{label}{hint && <small>{hint}</small>}</span>
      <div>{options.map(([id, text]) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} onClick={() => { game.playUi(CUE.click); onChange(id); }}>{text}</button>
      ))}</div>
    </div>
  );
}

// ------------------------------------------------------------------ frames

/** Header bar of docked panels: title, its key and the way to the sibling panels. */
const PANEL_TABS: readonly TabDef<PanelId>[] = [
  { id: 'character', label: 'Character', glyph: 'helm', action: 'character' },
  { id: 'skills', label: 'Skill Tree', glyph: 'tree', action: 'skills' },
  { id: 'paragon', label: 'Litany', glyph: 'paragon', action: 'paragon' },
  { id: 'settings', label: 'Settings', glyph: 'gear' },
  { id: 'help', label: 'Controls', glyph: 'book', action: 'help' },
];
export function HeadBar({ title, action, active, badges, children }: { title: string; action?: Action; active?: PanelId; badges?: Partial<Record<PanelId, boolean>>; children?: ReactNode }): ReactNode {
  const game = useGame();
  const keyOf = useKeyName();
  const key = action && keyOf(action);
  return (
    <header className="headbar">
      <h2>{title}</h2>
      {key && <><i className="tick" aria-hidden="true" /><Cap name={key} /></>}
      {active && <Tabs label="Panels" active={active} onSelect={(id) => game.openPanel(id)} tabs={PANEL_TABS.map((t) => ({ ...t, badge: badges?.[t.id] }))} />}
      {children}
    </header>
  );
}

/** Pale lead strip, the only light surface of a dialog. */
export const Strip = ({ children, id }: { children: ReactNode; id?: string }): ReactNode => <h2 className="strip" id={id}><i aria-hidden="true" />{children}<i aria-hidden="true" /></h2>;

/** `children` are further ways out, between the no and the yes. */
export function Confirm({ title, text, yes, onYes, onNo, children }: { title: string; text: ReactNode; yes: string; onYes: () => void; onNo: () => void; children?: ReactNode }): ReactNode {
  const ref = useFocusScope<HTMLDivElement>();
  useEscape(onNo);
  return (
    <div className="veil veil-top" onPointerDown={(e) => e.target === e.currentTarget && onNo()}>
      <div ref={ref} className="dialog confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text" tabIndex={-1} data-scope>
        <Strip id="confirm-title">{title}</Strip>
        <p id="confirm-text">{text}</p>
        <div className="actions"><Btn data-autofocus onClick={onNo}>Keep it</Btn>{children}<Btn kind="blood" onClick={onYes}>{yes}</Btn></div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ gamepad

const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 } as const;
/** While set, the next button answers a question of the page and does nothing else. */
let asked: ((button: string) => void) | null = null;
export function usePadAnswer(handler: ((button: string) => void) | null): void {
  useEffect(() => {
    asked = handler;
    return () => { asked = null; };
  }, [handler]);
}

const PAD_DIRS: readonly (readonly [Direction, number, number, number])[] = [['up', PAD.up, 1, -1], ['down', PAD.down, 1, 1], ['left', PAD.left, 0, -1], ['right', PAD.right, 0, 1]];
/** One step of a slider, as the arrow keys do it. */
function slide(input: HTMLInputElement, more: boolean): void {
  if (more) input.stepUp();
  else input.stepDown();
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * D-pad or left stick moves focus, A activates, X is the right-click action, Y locks, B and Start close, LB/RB change the tab.
 * A, B and Start act when they are let go: they may close the panel, and the same press would then reach the hero.
 */
export function useGamepad(root: RefObject<HTMLElement | null>, active: boolean, close: () => void): void {
  const onClose = useRef(close);
  useEffect(() => { onClose.current = close; });
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let old = -1;
    /** Buttons pressed while the panel was open. The press that opened it must not count. */
    let armed = 0;
    let heldDir = '';
    let repeatAt = 0;
    const onMouse = (e: PointerEvent): void => { if (e.movementX || e.movementY || e.type === 'pointerdown') delete root.current?.dataset.pad; };
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      const pad = readPad();
      if (!pad || !root.current) return;
      const el = topScope(root.current);
      let bits = 0;
      for (let i = 0; i < pad.buttons.length && i < 20; i++) if (pad.buttons[i]!.pressed) bits |= 1 << i;
      const focus = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement : null;
      const first = old < 0;
      if (asked) {
        // A browser shows a gamepad only after its first press, and that press is an answer too.
        const button = PAD_BUTTONS.find((_, i) => (bits & ~Math.max(0, old)) & (1 << i));
        old = bits;
        armed = 0;
        if (button) asked(button);
        return;
      }
      const down = first ? 0 : bits & ~old;
      const up = armed & ~bits;
      armed = (armed | down) & bits;
      old = bits;
      const hit = (mask: number, b: number): boolean => (mask & (1 << b)) !== 0;
      const dir = PAD_DIRS.find(([, b, axis, sign]) => hit(bits, b) || (pad.axes[axis] ?? 0) * sign > 0.6)?.[0] ?? '';
      if (down || (dir && !first)) root.current.dataset.pad = '';
      if (first) repeatAt = Infinity;
      else if (dir && (dir !== heldDir || now >= repeatAt)) {
        if (focus instanceof HTMLInputElement && (dir === 'left' || dir === 'right')) slide(focus, dir === 'right');
        else moveFocus(el, dir);
        repeatAt = now + (dir === heldDir ? 110 : 340);
      }
      heldDir = dir;
      if (hit(up, PAD.a)) focus?.click();
      if (hit(down, PAD.x)) focus?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      if (hit(down, PAD.y)) focus?.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
      if (hit(down, PAD.lb) || hit(down, PAD.rb)) {
        const tabs = [...el.querySelectorAll<HTMLElement>('[role=tab]')];
        const at = tabs.findIndex((t) => t.ariaSelected === 'true' || t.getAttribute('aria-selected') === 'true');
        tabs[at + (hit(down, PAD.rb) ? 1 : -1)]?.click();
      }
      if (hit(up, PAD.b) || hit(up, PAD.start)) onClose.current();
    };
    raf = requestAnimationFrame(tick);
    addEventListener('pointermove', onMouse);
    addEventListener('pointerdown', onMouse);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('pointermove', onMouse);
      removeEventListener('pointerdown', onMouse);
    };
  }, [active, root]);
}
