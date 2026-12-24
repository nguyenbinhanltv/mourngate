import { useEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { ClassId, Slot, type RarityT } from '../../core/ids';
import type { PanelId } from '../../api';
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
  { id: ClassId.Penitent, name: 'Penitent', weapon: 'Greatsword and ember', line: 'Walks into the crowd and makes it kneel. Heavy blows, chains and holy ground.', resource: 'Fervour' },
  { id: ClassId.Rimebinder, name: 'Rimebinder', weapon: 'Bone staff and frost', line: 'Freezes the dead where they stand and breaks them from afar.', resource: 'Hoar' },
];

/** Key caps per action-bar slot, as bound in core/input.ts. */
export const SLOT_KEYS: Readonly<Record<number, string>> = {
  [Slot.Basic]: 'mouse-left', [Slot.Core]: 'mouse-right', [Slot.Tactical]: 'Q', [Slot.Guard]: 'E', [Slot.Ultimate]: 'R', [Slot.Swap]: 'X', [Slot.Evade]: 'Space', [Slot.Potion]: 'F',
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
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select, a[href], [tabindex]:not([data-scope])';
const visible = (el: Element): boolean => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

/** Moves focus to the nearest control in a direction; shared by the arrow keys and the gamepad. */
export function moveFocus(root: HTMLElement, dir: Direction): void {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
  const from = all.includes(document.activeElement as HTMLElement) ? document.activeElement!.getBoundingClientRect() : null;
  if (!from) return void all[0]?.focus();
  const ax = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
  const ay = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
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
    const s = along + across * 3 + Math.abs(ax ? dy : dx) * 0.2;
    if (s < score) { score = s; best = el; }
  }
  best?.focus();
}

export const ARROWS: Readonly<Record<string, Direction>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** The innermost open dialog. */
export const topScope = (root: HTMLElement): HTMLElement => [...root.querySelectorAll<HTMLElement>('[data-scope]')].at(-1) ?? root;

/** Focus lives inside the returned element: first control on mount, Tab wraps around, arrows move, the old focus comes back. */
export function useFocusScope<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current!;
    const before = document.activeElement;
    (root.querySelector<HTMLElement>('[data-autofocus]') ?? root).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent): void => {
      const dir = ARROWS[e.key];
      const range = e.target instanceof HTMLInputElement && e.target.type === 'range';
      const own = (e.target as Element).closest('[data-own-arrows]') !== null;
      if (dir && (own || (range && (dir === 'left' || dir === 'right')))) return;
      if ((e.key === ' ' || e.key === 'Enter') && e.target !== root) return e.stopPropagation();
      if (dir) moveFocus(root, dir);
      else if (e.key === 'Tab') {
        const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && visible(el));
        const at = all.indexOf(document.activeElement as HTMLElement);
        const next = all[(at + (e.shiftKey ? (at < 0 ? 0 : -1) : 1) + all.length) % all.length];
        next?.focus();
      } else return;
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

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> { kind?: 'iron' | 'blood' | 'bare'; glyph?: GlyphName }
export function Btn({ kind = 'iron', glyph, className, children, onClick, type = 'button', ...rest }: BtnProps): ReactNode {
  const game = useGame();
  return (
    <button {...rest} type={type} className={cx('btn', `btn-${kind}`, className)} onClick={(e) => { game.playUi(CUE.click); onClick?.(e); }}>
      {glyph && <Glyph name={glyph} />}{children && <span>{children}</span>}
    </button>
  );
}

export function CloseBtn({ onClose }: { onClose: () => void }): ReactNode {
  return <button type="button" className="close" aria-label="Close" onClick={onClose}><Glyph name="close" /></button>;
}

export const Key = ({ children }: { children: ReactNode }): ReactNode => <kbd className="key">{children}</kbd>;

export interface TabDef<T extends string> { id: T; label: string; glyph?: GlyphName; badge?: boolean }
/** Tab row. With glyphs only the picture shows and the label becomes its name. */
export function Tabs<T extends string>({ tabs, active, onSelect, label, className }: { tabs: readonly TabDef<T>[]; active: T; onSelect: (id: T) => void; label: string; className?: string }): ReactNode {
  const game = useGame();
  return (
    <div className={cx('tabs', className)} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id} type="button" role="tab" aria-selected={t.id === active} aria-label={t.glyph ? t.label : undefined} title={t.glyph ? t.label : undefined}
          className={cx('tab', t.glyph && 'tab-glyph')} onClick={() => { if (t.id === active) return; game.playUi(CUE.click); onSelect(t.id); }}
        >
          {t.glyph ? <Glyph name={t.glyph} /> : t.label}
          {t.badge && <i className="badge" aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

export function Slider({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }): ReactNode {
  return (
    <label className={cx('row slider', disabled && 'off')}>
      <span>{label}</span>
      <input type="range" min={0} max={100} step={5} value={Math.round(value * 100)} disabled={disabled} style={{ '--at': value } as CSSProperties} onChange={(e) => onChange(Number(e.target.value) / 100)} />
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
export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }): ReactNode {
  const game = useGame();
  return (
    <div className="row choice" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div>{options.map(([id, text]) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} onClick={() => { game.playUi(CUE.click); onChange(id); }}>{text}</button>
      ))}</div>
    </div>
  );
}

// ------------------------------------------------------------------ frames

/** Header bar of docked panels: title, its key and the way to the sibling panels. */
const PANEL_TABS: readonly (TabDef<PanelId> & { key: string })[] = [
  { id: 'character', label: 'Character', glyph: 'helm', key: 'C' },
  { id: 'skills', label: 'Skill Tree', glyph: 'tree', key: 'K' },
  { id: 'paragon', label: 'Paragon Board', glyph: 'paragon', key: 'P' },
  { id: 'settings', label: 'Settings', glyph: 'gear', key: 'Esc' },
  { id: 'help', label: 'Controls', glyph: 'book', key: 'H' },
];
export function HeadBar({ title, hotkey, active, badges, children }: { title: string; hotkey?: string; active?: PanelId; badges?: Partial<Record<PanelId, boolean>>; children?: ReactNode }): ReactNode {
  const game = useGame();
  return (
    <header className="headbar">
      <h2>{title}</h2>
      {hotkey && <><i className="tick" aria-hidden="true" /><Key>{hotkey}</Key></>}
      {active && <Tabs label="Panels" active={active} onSelect={(id) => game.openPanel(id)} tabs={PANEL_TABS.map((t) => ({ ...t, badge: badges?.[t.id] }))} />}
      {children}
    </header>
  );
}

/** Pale lead strip, the only light surface of a dialog. */
export const Strip = ({ children, id }: { children: ReactNode; id?: string }): ReactNode => <h2 className="strip" id={id}><i aria-hidden="true" />{children}<i aria-hidden="true" /></h2>;

export function Confirm({ title, text, yes, onYes, onNo }: { title: string; text: string; yes: string; onYes: () => void; onNo: () => void }): ReactNode {
  const ref = useFocusScope<HTMLDivElement>();
  useEscape(onNo);
  return (
    <div className="veil veil-top" onPointerDown={(e) => e.target === e.currentTarget && onNo()}>
      <div ref={ref} className="dialog confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text" tabIndex={-1} data-scope>
        <Strip id="confirm-title">{title}</Strip>
        <p id="confirm-text">{text}</p>
        <div className="actions"><Btn data-autofocus onClick={onNo}>Keep it</Btn><Btn kind="blood" onClick={onYes}>{yes}</Btn></div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ gamepad

const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 } as const;
const PAD_DIRS: readonly (readonly [Direction, number, number, number])[] = [['up', PAD.up, 1, -1], ['down', PAD.down, 1, 1], ['left', PAD.left, 0, -1], ['right', PAD.right, 0, 1]];
/** D-pad or left stick moves focus, A activates, X is the right-click action, Y locks, B and Start close, LB/RB change the tab. */
export function useGamepad(root: RefObject<HTMLElement | null>, active: boolean, close: () => void): void {
  const onClose = useRef(close);
  useEffect(() => { onClose.current = close; });
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let old = -1;
    let heldDir = '';
    let repeatAt = 0;
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      const pad = navigator.getGamepads?.().find((p) => p?.connected);
      if (!pad || !root.current) return;
      const el = topScope(root.current);
      let bits = 0;
      for (let i = 0; i < pad.buttons.length && i < 20; i++) if (pad.buttons[i]!.pressed) bits |= 1 << i;
      // The press that opened the panel must not count.
      const down = old < 0 ? 0 : bits & ~old;
      const up = old < 0 ? 0 : old & ~bits;
      old = bits;
      const hit = (mask: number, b: number): boolean => (mask & (1 << b)) !== 0;
      const dir = PAD_DIRS.find(([, b, axis, sign]) => hit(bits, b) || (pad.axes[axis] ?? 0) * sign > 0.6)?.[0] ?? '';
      if (dir && (dir !== heldDir || now >= repeatAt)) { moveFocus(el, dir); repeatAt = now + (dir === heldDir ? 110 : 340); }
      heldDir = dir;
      const focus = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement : null;
      if (hit(down, PAD.a)) focus?.click();
      if (hit(down, PAD.x)) focus?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      if (hit(down, PAD.y)) focus?.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
      if (hit(down, PAD.lb) || hit(down, PAD.rb)) {
        const tabs = [...el.querySelectorAll<HTMLElement>('[role=tab]')];
        const at = tabs.findIndex((t) => t.ariaSelected === 'true' || t.getAttribute('aria-selected') === 'true');
        tabs[at + (hit(down, PAD.rb) ? 1 : -1)]?.click();
      }
      // On release: otherwise the same press would reach the game as a skill.
      if (hit(up, PAD.b) || hit(up, PAD.start)) onClose.current();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, root]);
}
