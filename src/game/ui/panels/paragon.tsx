import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { GLYPH, PARAGON_BOARDS, PARAGON_LEVEL, PARAGON_SIZE, PARAGON_SOCKET, PARAGON_START, ParagonKind, canAllocateParagon, freeParagonPoints, paragonText, type ParagonCell } from '../../systems/paragon';
import { useGame } from '../use-game';
import { Glyph, MouseGlyph, Rule } from './art';
import { PointsCard, TreeScreen, statGlyph } from './skills';
import { Btn, CLASSES, Confirm, cx, keyFocus } from './ui';

const KIND_NAME: Readonly<Record<number, string>> = {
  [ParagonKind.Start]: 'Threshold', [ParagonKind.Normal]: 'Common Stone', [ParagonKind.Magic]: 'Etched Stone', [ParagonKind.Rare]: 'Gilded Stone', [ParagonKind.Socket]: 'Heartstone', [ParagonKind.Gate]: 'Gate',
};
const REFUSED = { ok: '', unknown: '', owned: '', path: 'Not connected to your path', points: 'No paragon points left' } as const;

function CellTip({ cell, rect, owned }: { cell: ParagonCell; rect: DOMRect; owned: boolean }): ReactNode {
  const game = useGame();
  const ref = useRef<HTMLDivElement>(null);
  const state = canAllocateParagon(game.profile, cell.id);
  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    const x = rect.right + 12 + r.width < innerWidth - 8 ? rect.right + 12 : rect.left - r.width - 12;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.min(Math.max(8, rect.top - 8), innerHeight - r.height - 12))}px)`;
  }, [cell, rect, game.version]);
  return (
    <div ref={ref} className={cx('node-tip cell-tip', `k${cell.kind}`)} role="tooltip" id="cell-tip">
      <h3>{cell.name}</h3>
      <p className="pills"><span>{KIND_NAME[cell.kind]}</span>{owned && <span>Learned</span>}</p>
      <Rule />
      {paragonText(cell, game.profile.level).map((line, i) => <p key={i}>{line}</p>)}
      {cell.kind === ParagonKind.Start && <p>Every path begins at this door.</p>}
      {REFUSED[state] && <p className="why">{REFUSED[state]}</p>}
      <p className="card-hints">{state === 'ok' && <span><MouseGlyph button="left" />Learn</span>}</p>
    </div>
  );
}

/** Tracery behind the stones: the board is the glass of a rose window. */
const RoseWindow = (): ReactNode => (
  <svg className="rose" viewBox="-100 -100 200 200" aria-hidden="true">
    <g fill="none">
      {[97, 78, 51, 25].map((r) => <g key={r}><circle r={r} className="rose-iron" /><circle r={r} className="rose-light" /></g>)}
      {Array.from({ length: 16 }, (_, i) => (
        <g key={i} transform={`rotate(${i * 22.5})`}>
          <path d="M0-25V-51M0-78V-97" className="rose-iron" /><path d="M-15.2-76.5C-13-66-7-58 0-51 7-58 13-66 15.2-76.5" className="rose-iron" /><path d="M-15.2-76.5C-13-66-7-58 0-51 7-58 13-66 15.2-76.5" className="rose-light" />
          <circle cy="-87.5" r="6.5" className="rose-iron" /><circle cy="-87.5" r="6.5" className="rose-light" />
        </g>
      ))}
    </g>
  </svg>
);

const STEP: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -PARAGON_SIZE, ArrowDown: PARAGON_SIZE };

export function ParagonBoard({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const board = useRef<HTMLDivElement>(null);
  const p = game.profile;
  const cells = PARAGON_BOARDS[p.classId]!;
  const owned = p.paragon[p.classId]!;
  const has = new Set<number>([PARAGON_START, ...owned]);
  const free = freeParagonPoints(p);
  const [tip, setTip] = useState<{ id: number; rect: DOMRect } | null>(null);
  const [current, setCurrent] = useState<number>(PARAGON_START);
  const [asking, setAsking] = useState(false);
  const glyphOn = has.has(PARAGON_SOCKET);
  const inGlyph = (c: ParagonCell): boolean => Math.abs(c.row - Math.floor(PARAGON_SOCKET / PARAGON_SIZE)) + Math.abs(c.col - (PARAGON_SOCKET % PARAGON_SIZE)) <= GLYPH.radius;

  // Arrow keys walk along the stones; the general focus movement of the scope would jump over gaps.
  const onKeyDown = (e: KeyboardEvent): void => {
    const step = STEP[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    for (let id = current + step; id >= 0 && id < cells.length && (Math.abs(step) > 1 || Math.floor(id / PARAGON_SIZE) === Math.floor(current / PARAGON_SIZE)); id += step) {
      if (cells[id]!.kind === ParagonKind.Empty) continue;
      board.current!.querySelector<HTMLElement>(`[data-cell="${id}"]`)?.focus();
      return;
    }
  };
  return (
      <TreeScreen active="paragon" onClose={onClose}>
        <div className="board-frame">
          <RoseWindow />
          <div ref={board} className="board" role="grid" data-own-arrows aria-label={`Paragon board of the ${CLASSES[p.classId]!.name}`} onKeyDown={onKeyDown}>
            {Array.from({ length: PARAGON_SIZE }, (_, row) => (
              <div key={row} role="row">
                {cells.slice(row * PARAGON_SIZE, (row + 1) * PARAGON_SIZE).map((c) => {
                  if (c.kind === ParagonKind.Empty) return <i key={c.id} role="presentation" />;
                  const on = has.has(c.id);
                  const state = canAllocateParagon(p, c.id);
                  const joined = (d: number): boolean => on && has.has(c.id + d);
                  return (
                    <button
                      key={c.id} type="button" role="gridcell" data-cell={c.id} data-autofocus={c.id === current || undefined} tabIndex={c.id === current ? 0 : -1}
                      className={cx('pcell', `k${c.kind}`, on && 'on', state === 'ok' && 'open', glyphOn && inGlyph(c) && 'lit', joined(1) && 'jr', joined(PARAGON_SIZE) && 'jd')}
                      aria-describedby={tip?.id === c.id ? 'cell-tip' : undefined} aria-label={`${c.name}, ${KIND_NAME[c.kind]}${on ? ', learned' : state === 'ok' ? ', can be learned' : ''}`}
                      onPointerEnter={(e) => setTip({ id: c.id, rect: e.currentTarget.getBoundingClientRect() })} onPointerLeave={() => setTip(null)}
                      onFocus={(e) => { setCurrent(c.id); if (e.relatedTarget && keyFocus(e.currentTarget)) setTip({ id: c.id, rect: e.currentTarget.getBoundingClientRect() }); }} onBlur={() => setTip(null)}
                      onClick={() => game.allocateParagon(c.id)}
                    >
                      <Glyph name={c.kind === ParagonKind.Start ? 'door' : c.kind === ParagonKind.Gate ? 'gate' : c.kind === ParagonKind.Socket ? 'paragon' : statGlyph(c.bonuses[0]!.stat)} />
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <PointsCard spent={owned.length} free={free} what="Paragon Points" />
        {p.level < PARAGON_LEVEL && <p className="board-note">The board wakes at level {PARAGON_LEVEL}.</p>}
        <ul className="legend" aria-label="Kinds of stones">
          {[ParagonKind.Normal, ParagonKind.Magic, ParagonKind.Rare, ParagonKind.Socket, ParagonKind.Gate].map((k) => <li key={k}><i className={`pcell k${k}`} />{KIND_NAME[k]}</li>)}
        </ul>
        <footer className="bottombar"><Btn kind="blood" disabled={owned.length === 0} onClick={() => setAsking(true)}>Refund All</Btn></footer>
        {tip && <CellTip cell={cells[tip.id]!} rect={tip.rect} owned={has.has(tip.id)} />}
        {asking && <Confirm title="Unlearn" text={`Take back all ${owned.length} paragon stones of the ${CLASSES[p.classId]!.name}? Refunds are free.`} yes="Refund all" onNo={() => setAsking(false)} onYes={() => { setAsking(false); game.resetParagon(); }} />}
      </TreeScreen>
  );
}
