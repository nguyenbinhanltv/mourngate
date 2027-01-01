import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import type { GameApi, ItemRef } from '../../api';
import { Rarity, RARITY_NAMES } from '../../core/ids';
import { CRAFT, hasRelic, salvageYield } from '../../systems/crafting';
import { SETS, piecesWorn, setOf, wholeSet } from '../../systems/item-sets';
import { POWERS, affixOf, affixValueAt, baseOf, shownName, uniqueOf } from '../../systems/item-gen';
import { EQUIP_SLOT_NAMES, EquipSlot, type EquipSlotT, type Item, type ItemAffix, type StatId } from '../../systems/items';
import { canEquip, itemAt } from '../../systems/profile';
import { affixTotal, compareItem, implicitOf, itemPower, type Comparison } from '../../systems/stats-compute';
import { useGame } from '../use-game';
import { Glyph, MouseGlyph, Rule } from './art';
import { ItemPicture } from './item-art';
import { Btn, CLASSES, CUE, cx, int, keyFocus, pct, rarityClass, signed, useEscape } from './ui';

/** What a click means depends on the panel next to the inventory. */
export type ItemMode = 'character' | 'stash' | 'smith';
/** Values of data-drop: where a dragged item may land. */
type DropZone = 'bag' | 'stash' | 'worn' | 'anvil';

const isPercent = (stat: StatId): boolean => affixOf(stat)?.growth === 'percent';
/** 0.125 -> "12.5%", 34 -> "34". */
export const statValue = (stat: StatId, v: number): string => (isPercent(stat) ? pct(Math.abs(v)) : Math.abs(v) >= 10 ? int(Math.abs(v)) : String(Math.round(Math.abs(v) * 10) / 10));
export const statName = (stat: StatId): string => affixOf(stat)?.label ?? stat;
/** Lowest and highest value of an affix on this item, upgrades included. */
export function affixRange(it: Item, stat: StatId): string {
  const def = affixOf(stat);
  if (!def) return '';
  const at = (roll: number): string => statValue(stat, affixTotal(it, { stat, roll, value: affixValueAt(def, it.ilvl, roll) }));
  const [lo, hi] = [at(0), at(1)];
  return lo === hi ? '' : `[${lo.replace('%', '')} – ${hi.replace('%', '')}]${isPercent(stat) ? '%' : ''}`;
}
export const implicitLabel = (slot: EquipSlotT): string => (slot === EquipSlot.Weapon ? 'Damage per Hit' : slot === EquipSlot.Helm || slot === EquipSlot.Armor ? 'Armour' : 'Resistance');
/** What a stat adds up to on one item: affixes plus the fixed trait of the base. */
const statOn = (it: Item | null, stat: StatId): number => {
  if (!it) return 0;
  const trait = baseOf(it.base)?.trait;
  return it.affixes.reduce((sum, a) => (a.stat === stat ? sum + affixTotal(it, a) : sum), trait?.stat === stat ? trait.value : 0);
};

const Delta = ({ v, text }: { v: number; text: string }): ReactNode => (Math.abs(v) < 1e-6 ? null : <em className={v > 0 ? 'up' : 'down'}> ({signed(v, text)})</em>);

function AffixLine({ it, a, worn }: { it: Item; a: ItemAffix; worn: Item | null | undefined }): ReactNode {
  const v = affixTotal(it, a);
  const d = worn === undefined ? 0 : v - statOn(worn, a.stat);
  return (
    <li className={cx(a.rerolled && 'rerolled', a.roll > 0.94 && 'perfect')}>
      <b>+{statValue(a.stat, v)}</b> {statName(a.stat)} <small>{affixRange(it, a.stat)}</small><Delta v={d} text={statValue(a.stat, d)} />
    </li>
  );
}

/** The set an item belongs to: what it does, and which of its pieces are worn. */
function SetLines({ id, here }: { id: number; here: string }): ReactNode {
  const { profile } = useGame();
  const set = SETS[id]!;
  const gear = profile.equipped[profile.classId]!;
  const has = (base: string): boolean => gear.some((it) => it !== null && it.base === base && setOf(it) === id);
  const n = piecesWorn(gear, id);
  return (
    <div className={cx('set', n === set.pieces.length && 'whole')}>
      <p><b>{set.name}</b> <small>{n} of {set.pieces.length} worn</small></p>
      <ul>{set.pieces.map((base) => <li key={base} className={cx(has(base) && 'on', base === here && 'here')}>{baseOf(base)!.name}{has(base) && <span className="sr"> (worn)</span>}</li>)}</ul>
      <p className="set-text">{set.text(profile.classId)}</p>
    </div>
  );
}

/** `worn`: item to compare with, null = the slot is empty, undefined = no comparison. */
function ItemCard({ it, worn, score, strip, children }: { it: Item; worn?: Item | null; score?: Comparison; strip?: string; children?: ReactNode }): ReactNode {
  const game = useGame();
  const base = baseOf(it.base);
  const unique = uniqueOf(it);
  const power = POWERS[it.power];
  const imp = implicitOf(it);
  const dImp = worn === undefined ? 0 : imp - (worn ? implicitOf(worn) : 0);
  const dPower = worn === undefined ? 0 : itemPower(it) - (worn ? itemPower(worn) : 0);
  const lost = worn ? worn.affixes.filter((a) => statOn(it, a.stat) === 0) : [];
  const lostPower = worn && worn.power >= 0 && worn.power !== it.power ? POWERS[worn.power] : undefined;
  const set = setOf(it);
  const whole = wholeSet(game.profile.equipped[game.profile.classId]!);
  const lostSet = worn && whole >= 0 && setOf(worn) === whole && set !== whole ? SETS[whole] : undefined;
  const wrongClass = !canEquip(game.profile.classId, it);
  return (
    <article className={cx('card', rarityClass(it.rarity))}>
      {strip && <p className="strip"><i aria-hidden="true" />{strip}<i aria-hidden="true" /></p>}
      <div className="card-in">
        <CardCorners />
        <ItemPicture base={it.base} />
        <h3>{shownName(it)}</h3>
        <p className="card-kind">{RARITY_NAMES[it.rarity]} {EQUIP_SLOT_NAMES[it.slot]}</p>
        <p>Grade {int(itemPower(it))}<Delta v={dPower} text={int(Math.abs(dPower))} /></p>
        {it.upgraded > 0 && <p className="quenched">Quenched <Pips n={it.upgraded} /></p>}
        <Rule />
        <p className="implicit">{int(imp)} {implicitLabel(it.slot)}<Delta v={dImp} text={int(Math.abs(dImp))} /></p>
        {base && <ul className="affixes trait"><li>+{statValue(base.trait.stat, base.trait.value)} {statName(base.trait.stat)}</li></ul>}
        {it.affixes.length > 0 && <><Rule /><ul className="affixes">{it.affixes.map((a, i) => <AffixLine key={i} it={it} a={a} worn={worn} />)}</ul></>}
        {power && <p className="power"><Glyph name="star" /><span><b>{power.name}.</b> {power.text} <small>{hasRelic(game.profile, it.power) ? 'The smith keeps this relic.' : 'The smith does not have this relic yet.'}</small></span></p>}
        {set >= 0 && <SetLines id={set} here={it.base} />}
        {unique && <p className="lore">{unique.lore}</p>}
        {(lost.length > 0 || lostPower || lostSet) && (
          <div className="lost"><p>What you would lose</p><ul className="affixes">
            {lost.map((a, i) => <li key={i}>−{statValue(a.stat, affixTotal(worn!, a))} {statName(a.stat)}</li>)}
            {lostPower && <li>{lostPower.name}</li>}
            {lostSet && <li>{lostSet.name}</li>}
          </ul></div>
        )}
        {score && (
          <dl className="score">
            <dt>Attack</dt><dd className={score.attack > 0 ? 'up' : score.attack < 0 ? 'down' : ''}>{score.attack === 0 ? '0' : signed(score.attack, int(Math.abs(score.attack)))}</dd>
            <dt>Toughness</dt><dd className={score.toughness > 0 ? 'up' : score.toughness < 0 ? 'down' : ''}>{score.toughness === 0 ? '0' : signed(score.toughness, int(Math.abs(score.toughness)))}</dd>
          </dl>
        )}
        <p className="card-foot">
          {wrongClass && base && <span className="down">Only for the {CLASSES[base.classId]?.name}</span>}
          <span>Item level {it.ilvl}</span>{it.locked && <span><Glyph name="lock" /> Locked</span>}
        </p>
      </div>
      {children}
    </article>
  );
}
export const Pips = ({ n }: { n: number }): ReactNode => (
  <span className="pips" role="img" aria-label={`${n} of ${CRAFT.maxUpgrade}`}>{Array.from({ length: CRAFT.maxUpgrade }, (_, i) => <i key={i} className={cx(i < n && 'on')} />)}</span>
);
/** Reliquary plate corners: a coffin nail in a cut-out. */
const CardCorners = (): ReactNode => (
  <>{['tl', 'tr', 'bl', 'br'].map((c) => (
    <svg key={c} className={`corner corner-${c}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M1 24V12C8 12 12 8 12 1h12M1 1h7v7H1zM4.5 13C5 18 6 21 9 24M13 4.5c5 .5 8 1.5 11 4.5" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M4.5 2l2.5 2.5L4.5 7 2 4.5z" fill="currentColor" /></svg>
  ))}</>
);

// ------------------------------------------------------------------ shared state of cells, tooltips and dragging

interface Tip { at: ItemRef; cell: HTMLElement; rect: DOMRect; pinned: boolean; byKey: boolean }
interface ItemsValue {
  mode: ItemMode;
  pinned: ItemRef | null;
  dragged: ItemRef | null;
  chosen: ItemRef | null;
  show(at: ItemRef, cell: HTMLElement): void;
  hide(): void;
  pin(at: ItemRef, cell: HTMLElement, byKey: boolean): void;
  act(at: ItemRef): void;
  dragStart(at: ItemRef, base: string, e: PointerEvent): void;
  dragMove(e: PointerEvent): void;
  dragEnd(e: PointerEvent): void;
  dragCancel(): void;
}
const ItemsContext = createContext<ItemsValue | null>(null);
const useItems = (): ItemsValue => {
  const v = useContext(ItemsContext);
  if (!v) throw new Error('item cell outside <ItemsProvider>');
  return v;
};
export const sameRef = (a: ItemRef | null, b: ItemRef | null): boolean => a !== null && b !== null && a.where === b.where && a.index === b.index;

/** The main action of an item: right click, double click, E, or the pad's X. */
const mainAction = (mode: ItemMode, at: ItemRef): string =>
  mode === 'smith' ? 'To the anvil' : at.where === 'stash' ? 'Take' : at.where === 'equipped' ? 'Unequip' : mode === 'stash' ? 'Store' : 'Equip';
function runMain(game: GameApi, mode: ItemMode, at: ItemRef, choose: (at: ItemRef) => void): void {
  if (mode === 'smith') { choose(at); game.playUi(CUE.select); return; }
  if (at.where === 'stash') game.fromStash(at.index);
  else if (at.where === 'equipped') game.unequip(at.index);
  else if (mode === 'stash') game.toStash(at.index);
  else game.equip(at.index);
}

function dropItem(game: GameApi, index: number): void {
  if (game.profile.inventory[index]?.locked) game.playUi(CUE.denied);
  else game.drop(index);
}

/** compareItem runs the whole stat sheet twice; one answer per item and state of the profile is enough. */
const gains = new WeakMap<Item, { version: number; gain: Comparison }>();
function gainOf(game: GameApi, it: Item): Comparison {
  let g = gains.get(it);
  if (g?.version !== game.version) gains.set(it, g = { version: game.version, gain: compareItem(game.profile, it) });
  return g.gain;
}

export function ItemsProvider({ mode, chosen = null, onChoose, children }: { mode: ItemMode; chosen?: ItemRef | null; onChoose?: (at: ItemRef) => void; children: ReactNode }): ReactNode {
  const game = useGame();
  const [tip, setTip] = useState<Tip | null>(null);
  const [drag, setDrag] = useState<{ at: ItemRef; base: string } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const start = useRef({ x: 0, y: 0 });
  const zone = useRef<Element | null>(null);
  const choose = useCallback((at: ItemRef) => onChoose?.(at), [onChoose]);
  const pinned = tip?.pinned ? tip.at : null;
  const act = useCallback((at: ItemRef) => { setTip(null); runMain(game, mode, at, choose); }, [game, mode, choose]);

  const value = useMemo<ItemsValue>(() => {
    const markZone = (el: Element | null): void => {
      if (zone.current === el) return;
      zone.current?.removeAttribute('data-over');
      el?.setAttribute('data-over', '');
      zone.current = el;
    };
    const place = (e: PointerEvent): void => { ghost.current?.style.setProperty('transform', `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`); };
    return {
      mode, chosen, pinned, dragged: drag?.at ?? null, act,
      show: (at, cell) => {
        const it = itemAt(game.profile, at);
        setTip((t) => (t?.pinned ? t : it ? { at, cell, rect: cell.getBoundingClientRect(), pinned: false, byKey: false } : null));
      },
      hide: () => setTip((t) => (t?.pinned ? t : null)),
      pin: (at, cell, byKey) => {
        const it = itemAt(game.profile, at);
        game.playUi(CUE.select);
        setTip((t) => (it && !(t?.pinned && sameRef(t.at, at)) ? { at, cell, rect: cell.getBoundingClientRect(), pinned: true, byKey } : null));
      },
      dragStart: (at, base, e) => { start.current = { x: e.clientX, y: e.clientY }; setTip(null); setDrag({ at, base }); },
      dragMove: (e) => {
        place(e);
        markZone(document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]') ?? null);
      },
      dragEnd: (e) => {
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const target = under?.closest<HTMLElement>('[data-drop]')?.dataset.drop as DropZone | undefined;
        const at = drag?.at;
        markZone(null);
        setDrag(null);
        if (!at) return;
        if (target === 'anvil') choose(at);
        else if (target === 'worn' && at.where === 'inventory') game.equip(at.index);
        else if (target === 'stash' && at.where === 'inventory') game.toStash(at.index);
        else if (target === 'bag' && at.where === 'stash') game.fromStash(at.index);
        else if (target === 'bag' && at.where === 'equipped') game.unequip(at.index);
        else if (!target && !under?.closest('.mg-panel') && at.where === 'inventory') dropItem(game, at.index);
      },
      dragCancel: () => { markZone(null); setDrag(null); },
    };
  // Without the hovered tip in here, moving over the grid renders the tooltip alone and not every cell.
  }, [game, mode, chosen, choose, act, pinned, drag]);

  useLayoutEffect(() => {
    if (drag) ghost.current?.style.setProperty('transform', `translate(${start.current.x}px, ${start.current.y}px) translate(-50%, -50%)`);
  }, [drag]);

  const item = tip ? itemAt(game.profile, tip.at) : null;
  const dragging = drag ? itemAt(game.profile, drag.at) : null;
  return (
    <ItemsContext value={value}>
      {children}
      {tip && item && <Tooltip tip={tip} it={item} mode={mode} act={act} close={() => setTip(null)} />}
      {dragging && <div ref={ghost} className={cx('ghost', rarityClass(dragging.rarity))} aria-hidden="true"><ItemPicture base={dragging.base} /></div>}
    </ItemsContext>
  );
}

function Tooltip({ tip, it, mode, act, close }: { tip: Tip; it: Item; mode: ItemMode; act: (at: ItemRef) => void; close: () => void }): ReactNode {
  const game = useGame();
  const p = game.profile;
  const ref = useRef<HTMLDivElement>(null);
  const worn = p.equipped[p.classId]?.[it.slot] ?? null;
  const compare = tip.at.where !== 'equipped' && canEquip(p.classId, it);
  const score = compare ? gainOf(game, it) : undefined;
  const onClose = useRef(close);
  useLayoutEffect(() => { onClose.current = close; });
  useEscape(tip.pinned ? close : null);

  useLayoutEffect(() => {
    const el = ref.current!;
    const { width, height } = el.getBoundingClientRect();
    const gap = 8;
    // Panels hang on both edges, so the card always opens towards the middle of the screen.
    const toLeft = tip.rect.left + tip.rect.width / 2 > innerWidth / 2;
    const x = toLeft ? Math.max(gap, tip.rect.left - width - gap) : Math.min(innerWidth - width - gap, tip.rect.right + gap);
    const y = Math.min(Math.max(gap, tip.rect.bottom - height), innerHeight - height - gap);
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(gap, y))}px)`;
    el.classList.toggle('tight', height > innerHeight - gap * 2);
    el.classList.toggle('mirror', !toLeft);
  }, [tip, it, game.version]);
  useLayoutEffect(() => {
    if (!tip.pinned) return;
    const el = ref.current!;
    if (tip.byKey) el.querySelector<HTMLElement>('button')?.focus();
    const onOutside = (e: globalThis.PointerEvent): void => { if (!el.contains(e.target as Node) && !(e.target as Element).closest('.cell')) onClose.current(); };
    addEventListener('pointerdown', onOutside, true);
    return () => {
      removeEventListener('pointerdown', onOutside, true);
      if (el.contains(document.activeElement)) tip.cell.focus();
    };
  }, [tip]);

  // Set by hand: the cells do not render again for the tip under the pointer.
  useLayoutEffect(() => {
    if (tip.pinned) return;
    tip.cell.setAttribute('aria-describedby', 'item-tip');
    return () => tip.cell.removeAttribute('aria-describedby');
  }, [tip]);

  const { at } = tip;
  const bag = at.where === 'inventory';
  return (
    <div ref={ref} className={cx('tip', tip.pinned && 'pinned')} role={tip.pinned ? 'dialog' : 'tooltip'} aria-label={shownName(it)} id="item-tip">
      {compare && worn && <ItemCard it={worn} strip="Equipped" />}
      <ItemCard it={it} worn={compare ? worn : undefined} score={score}>
        {tip.pinned ? (
          <div className="card-actions">
            <Btn kind="blood" onClick={() => act(at)}>{mainAction(mode, at)}</Btn>
            {at.where !== 'equipped' && <Btn glyph={it.locked ? 'unlock' : 'lock'} aria-label={it.locked ? 'Unlock' : 'Lock'} title={it.locked ? 'Unlock' : 'Lock'} onClick={() => game.toggleLock(at)} />}
            {bag && mode === 'smith' && <Btn glyph="hammer" disabled={it.locked} onClick={() => { close(); game.salvage(at.index); }}>Salvage</Btn>}
            {bag && mode !== 'smith' && <Btn glyph="drop" aria-label="Drop" title="Drop" disabled={it.locked} onClick={() => { close(); game.drop(at.index); }} />}
          </div>
        ) : (
          <p className="card-hints">
            {mode === 'smith' ? <><span><MouseGlyph button="left" />To the anvil</span>{bag && <span><Glyph name="hammer" />{salvageYield(it).ash} ash</span>}</> : (
              <><span><MouseGlyph button="right" />{mainAction(mode, at)}</span><span><MouseGlyph button="left" />Details</span>{bag && <span><MouseGlyph button="drag" />Drop</span>}</>
            )}
          </p>
        )}
      </ItemCard>
    </div>
  );
}

const DRAG_START_PX = 6;
/** Ghost picture of an empty equipment slot. */
const EMPTY_BASE: Readonly<Record<EquipSlotT, string>> = {
  [EquipSlot.Weapon]: 'greatsword', [EquipSlot.Helm]: 'greathelm', [EquipSlot.Armor]: 'plate_penitent', [EquipSlot.Ring]: 'ring_iron', [EquipSlot.Amulet]: 'amulet_bell',
};

export function ItemCell({ at, tabIndex, onFocusCell }: { at: ItemRef; tabIndex?: number; onFocusCell?: () => void }): ReactNode {
  const game = useGame();
  const items = useItems();
  const p = game.profile;
  const it = itemAt(p, at);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const swallow = useRef(false);
  const [, redraw] = useState(0);
  const usable = !it || canEquip(p.classId, it);
  const gain = it && usable && at.where !== 'equipped' ? gainOf(game, it) : null;
  const better = gain !== null && gain.attack >= 0 && gain.toughness >= 0 && gain.attack + gain.toughness > 0;
  const fresh = it !== null && at.where !== 'equipped' && it.isNew === true;
  const slotName = at.where === 'equipped' ? EQUIP_SLOT_NAMES[at.index] : null;
  const label = it
    ? `${slotName ? `${slotName}: ` : ''}${shownName(it)}, ${RARITY_NAMES[it.rarity]}, grade ${itemPower(it)}${it.locked ? ', locked' : ''}${fresh ? ', new' : ''}${better ? ', better than equipped' : ''}`
    : slotName ? `${slotName}: empty` : 'Empty';

  const show = (cell: HTMLElement): void => {
    items.show(at, cell);
    // A look takes the "new" mark away. Nothing else depends on it, so it needs no version bump.
    if (fresh) { it.isNew = false; redraw((n) => n + 1); }
  };
  const onPointerDown = (e: PointerEvent<HTMLElement>): void => {
    if (e.button !== 0 || !it) return;
    press.current = { x: e.clientX, y: e.clientY, dragging: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent): void => {
    const s = press.current;
    if (!s || !it) return;
    if (!s.dragging && Math.hypot(e.clientX - s.x, e.clientY - s.y) > DRAG_START_PX) { s.dragging = true; items.dragStart(at, it.base, e); }
    if (s.dragging) items.dragMove(e);
  };
  const onPointerUp = (e: PointerEvent): void => {
    if (press.current?.dragging) {
      // The browser sends a click right after this event; it belongs to the drag.
      swallow.current = true;
      setTimeout(() => { swallow.current = false; });
      items.dragEnd(e);
    }
    press.current = null;
  };
  const onPointerCancel = (): void => {
    if (press.current?.dragging) items.dragCancel();
    press.current = null;
  };
  const onClick = (e: MouseEvent<HTMLElement>): void => {
    if (swallow.current) return;
    if (items.mode === 'smith' && it && e.detail > 0) items.act(at);
    else items.pin(at, e.currentTarget, e.detail === 0);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!it) return;
    const key = e.key.toLowerCase();
    if (key === 'e') items.act(at);
    else if (key === 'l' && at.where !== 'equipped') game.toggleLock(at);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && at.where === 'inventory') { items.hide(); dropItem(game, at.index); }
    else return;
    e.preventDefault();
  };
  return (
    <button
      type="button" role={at.where === 'equipped' ? undefined : 'gridcell'} aria-label={label} tabIndex={tabIndex} data-drop={at.where === 'equipped' ? 'worn' : at.where === 'stash' ? 'stash' : 'bag'}
      className={cx('cell', it ? rarityClass(it.rarity) : 'empty', !usable && 'unusable', sameRef(items.pinned, at) && 'picked', sameRef(items.chosen, at) && 'chosen', sameRef(items.dragged, at) && 'lifted')}
      onPointerEnter={(e) => { if (!press.current) show(e.currentTarget); }} onPointerLeave={items.hide}
      onFocus={(e) => { onFocusCell?.(); if (keyFocus(e.currentTarget)) show(e.currentTarget); }} onBlur={items.hide}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
      onClick={onClick} onDoubleClick={() => it && items.mode !== 'smith' && items.act(at)}
      onContextMenu={(e) => { e.preventDefault(); if (it) items.act(at); }} onKeyDown={onKeyDown}
    >
      {it ? <ItemPicture base={it.base} /> : at.where === 'equipped' && <ItemPicture base={EMPTY_BASE[at.index]} />}
      {it && <CellFrame />}
      {it && it.upgraded > 0 && <span className="cell-pips" aria-hidden="true">{Array.from({ length: it.upgraded }, (_, i) => <i key={i} />)}</span>}
      {it?.locked && <Glyph name="lock" className="mark-lock" />}
      {fresh && <i className="badge" aria-hidden="true" />}
      {it && it.rarity === Rarity.Unique && <Glyph name="star" className="mark-star" />}
      {better && <Glyph name="up" className="mark-up" />}
    </button>
  );
}
const CellFrame = (): ReactNode => (
  <svg className="cell-frame" viewBox="0 0 36 54" preserveAspectRatio="none" aria-hidden="true">
    <path d="M1.5 6.5C4.5 6.5 6.5 4.5 6.5 1.5H29.5C29.5 4.5 31.5 6.5 34.5 6.5V47.5C31.5 47.5 29.5 49.5 29.5 52.5H6.5C6.5 49.5 4.5 47.5 1.5 47.5Z" fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" />
    <path d="M2 2h1.8v1.8H2zM32.2 2H34v1.8h-1.8zM2 50.2h1.8V52H2zM32.2 50.2H34V52h-1.8z" fill="currentColor" />
  </svg>
);

/** Inventory or stash. One tab stop; arrows move between the cells. */
export function ItemGrid({ where, count, columns, label }: { where: 'inventory' | 'stash'; count: number; columns: number; label: string }): ReactNode {
  const [current, setCurrent] = useState(0);
  const rows = Math.ceil(count / columns);
  return (
    <div className={`grid grid-${where}`} role="grid" aria-label={label}>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} role="row">
          {Array.from({ length: Math.min(columns, count - row * columns) }, (_, col) => {
            const index = row * columns + col;
            return <ItemCell key={index} at={{ where, index }} tabIndex={index === current ? 0 : -1} onFocusCell={() => setCurrent(index)} />;
          })}
        </div>
      ))}
    </div>
  );
}
