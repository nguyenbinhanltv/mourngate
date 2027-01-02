import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Slot } from '../../core/ids';
import { mouseFor, SLOT_KEYS } from '../../core/keys';
import type { Profile, StatId } from '../../systems/items';
import { freeParagonPoints } from '../../systems/paragon';
import {
  SECTION_GATES, SECTION_SLOTS, SKILL_TREES, canAllocateSkill, freeSkillPoints, nodeRank, pointCalls, skillEdges, skillNode, skillText, spentPoints, type SkillModId, type SkillNode,
} from '../../systems/skill-tree';
import { getIcon } from '../icons';
import { NOT_BACK } from '../lead';
import { useGame } from '../use-game';
import { Glyph, MouseGlyph, Rule, type GlyphName } from './art';
import { Marked, SLOT_NAMES, skillBody, skillLines, skillOf, typeName } from './skill-text';
import { Btn, Cap, CLASSES, CloseBtn, Confirm, CUE, cx, keyFocus, Tabs, useKeyName } from './ui';

const STAT_GLYPH: Partial<Record<StatId, GlyphName>> = {
  hpPct: 'heart', maxHp: 'heart', hpRegen: 'heart', bleedDamage: 'blood', physicalDamage: 'sword', damagePct: 'swords', fireDamage: 'flame', frostDamage: 'flake', shadowDamage: 'moon', holyDamage: 'star',
  vulnerableDamage: 'aim', critChance: 'eye', critDamage: 'skull', overpowerDamage: 'hammer', moveSpeed: 'boot', evadeCooldown: 'boot', cooldownReduction: 'hourglass', armor: 'shield', resist: 'shield',
  barrierPower: 'bell', attackSpeed: 'swords', maxResource: 'waves', resourceGain: 'waves', staggerPower: 'hammer', magicFind: 'eye', goldFind: 'chest', areaSize: 'aim',
};
export const statGlyph = (stat: StatId): GlyphName => STAT_GLYPH[stat] ?? 'star';
const MOD_GLYPH: Readonly<Record<SkillModId, GlyphName>> = {
  thirdHitWave: 'waves', bleedEdge: 'blood', swiftRite: 'hourglass', twinWave: 'waves', emberground: 'flame', critDetonate: 'star', emberTrail: 'flame', extraCharge: 'boot', phaseStrike: 'sword',
  widerNoose: 'aim', drag: 'refund', echo: 'swords', thornedWard: 'star', cleansing: 'heart', bulwark: 'shield', fourthPulse: 'bell', sanctuary: 'gate', finalVerse: 'skull',
  splitShards: 'flake', deepChill: 'waves', pierce: 'sword', twinStar: 'star', hungryStar: 'moon', shatterBurst: 'aim', frostStep: 'boot', decoy: 'helm',
  widerGrasp: 'aim', brittle: 'bones', secondFrost: 'flake', mirrorShroud: 'eye', iceArmor: 'shield', frostNova: 'star', longWinter: 'hourglass', blackIce: 'moon', devour: 'skull',
};
const nodeGlyph = (n: SkillNode): GlyphName | null => (n.kind === 'passive' ? statGlyph(n.stat!) : n.kind === 'mod' ? MOD_GLYPH[n.id as SkillModId] : null);
const slotIcon = (classId: number, slot: number): string => getIcon(skillOf(classId, slot)?.id ?? 'evade');

/** The skill itself and not what belongs to it: one that has not come back cannot be used, whatever it has learned. */
const isGone = (p: Profile, n: SkillNode): boolean => n.kind === 'hub' && !(p.strength & (1 << n.slot));

export const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Full-screen frame shared by the skill tree and the Litany. */
export function TreeScreen({ active, onClose, children }: { active: 'skills' | 'paragon'; onClose: () => void; children: ReactNode }): ReactNode {
  const game = useGame();
  const p = game.profile;
  return (
    <section className="mg-panel full" aria-label={active === 'skills' ? 'Skill tree' : 'Litany'}>
      <div className="tree-bg" aria-hidden="true"><i /><i /></div>
      {children}
      <header className="topbar">
        <Tabs label="Growth" active={active} onSelect={(id) => game.openPanel(id)} tabs={[{ id: 'skills', label: 'Skill Tree', badge: pointCalls(p) }, { id: 'paragon', label: 'Litany', badge: freeParagonPoints(p) > 0 }]} />
        <CloseBtn onClose={onClose} />
      </header>
      <div className="classes" role="radiogroup" aria-label="Class">
        {CLASSES.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={c.id === p.classId} onClick={() => { if (c.id === p.classId) return; game.playUi(CUE.select); game.selectClass(c.id); }}>
            <Glyph name={c.id === 0 ? 'flame' : 'flake'} />{c.name}
          </button>
        ))}
      </div>
    </section>
  );
}
export function PointsCard({ spent, free, what, unit = 'point' }: { spent: number; free: number; what: string; unit?: string }): ReactNode {
  return (
    <div className="points" role="status">
      <p><i>{count(spent, unit)} spent</i></p><h2>{what}</h2>
      <p className={cx('points-free', free > 0 && 'on')}><span><b>{free}</b></span></p>
    </div>
  );
}

// ------------------------------------------------------------------ geometry: tree units -> --u

const UNIT_X = 98;
const UNIT_Y = 118;
const MID_X = 84;
const MID_Y = 132;
const WORLD_W = MID_X * 2;
const WORLD_H = MID_Y * 2;
const wx = (n: SkillNode): number => MID_X + n.x * UNIT_X;
const wy = (n: SkillNode): number => MID_Y + n.y * UNIT_Y;
const at = (n: SkillNode): string => `${wx(n).toFixed(1)} ${wy(n).toFixed(1)}`;

/** Trunk pieces hub -> passive -> hub, and how far the points spent have filled each. */
function trunks(classId: number, skills: Readonly<Record<string, number>>): { d: string; fill: number }[] {
  const nodes = SKILL_TREES[classId]!;
  const hubs = nodes.filter((n) => n.kind === 'hub');
  return hubs.slice(0, -1).map((hub, i) => {
    const bend = nodes.find((n) => n.kind === 'passive' && n.section === i && n.parent === null)!;
    const need = SECTION_GATES[i + 1]! - SECTION_GATES[i]!;
    const fill = Math.min(1, Math.max(0, (spentPoints(skills, classId, i + 1) - SECTION_GATES[i]!) / need));
    return { d: `M${at(hub)}L${at(bend)}L${at(hubs[i + 1]!)}`, fill };
  });
}

function Wires({ classId, skills }: { classId: number; skills: Readonly<Record<string, number>> }): ReactNode {
  const spine = trunks(classId, skills);
  const last = SKILL_TREES[classId]!.find((n) => n.section === SECTION_SLOTS.length - 1 && n.kind === 'passive' && n.parent === null)!;
  const lastHub = SKILL_TREES[classId]!.find((n) => n.section === SECTION_SLOTS.length - 1 && n.kind === 'hub')!;
  const twigs = skillEdges(classId).map(([a, b]) => [skillNode(classId, a)!, skillNode(classId, b)!] as const).filter(([, b]) => b.parent !== null);
  const tail = [lastHub, last] as const;
  return (
    <svg className="wires" viewBox={`0 0 ${WORLD_W} ${WORLD_H}`} aria-hidden="true">
      <defs>
        <filter id="ember" x="0" y="0" width={WORLD_W} height={WORLD_H} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".5" numOctaves="3" seed="4" />
          <feColorMatrix values="1.7 0 0 0 -.16  .6 0 0 0 -.23  .42 0 0 0 -.16  0 0 0 0 1" />
          <feComposite in2="SourceGraphic" operator="in" />
        </filter>
      </defs>
      <g className="twigs">
        {[tail, ...twigs].map(([a, b]) => {
          const on = nodeRank(skills, b) > 0;
          const d = `M${at(a)}L${at(b)}`;
          return <g key={b.id} className={cx(on && 'on')}><path className="w-shadow" d={d} /><path className="w-iron" d={d} /><path className="w-core" d={d} /></g>;
        })}
      </g>
      <g className="spine">
        {spine.map((t, i) => (
          <g key={i}>
            <path className="s-shadow" d={t.d} /><path className="s-rail" d={t.d} /><path className="s-bars" d={t.d} /><path className="s-light" d={t.d} /><path className="s-bed" d={t.d} />
            <path className="s-glow" d={t.d} pathLength={1} style={{ strokeDashoffset: 1 - t.fill }} /><path className="s-edge" d={t.d} pathLength={1} style={{ strokeDashoffset: 1 - t.fill }} />
          </g>
        ))}
        <g filter="url(#ember)">{spine.map((t, i) => <path key={i} className="s-fill" d={t.d} pathLength={1} style={{ strokeDashoffset: 1 - t.fill }} />)}</g>
      </g>
    </svg>
  );
}

/** Forged seat of a node: diamond, or a ring for passives, with thorn tips. */
const Seat = ({ kind }: { kind: SkillNode['kind'] }): ReactNode => (
  <svg className="seat" viewBox="-50 -50 100 100" aria-hidden="true">
    {kind === 'passive' ? (
      <><circle r="46" className="seat-out" /><circle r="39" className="seat-in" /><path d="M0-50l5 8-5 5-5-5zM0 50l5-8-5-5-5 5zM-50 0l8 5 5-5-5-5zM50 0l-8 5-5-5 5-5z" className="seat-tip" /></>
    ) : (
      <><path d="M0-49L49 0 0 49-49 0Z" className="seat-out" /><path d="M0-41L41 0 0 41-41 0Z" className="seat-in" />{kind === 'hub' && <path d="M0-50l5 9-5 5-5-5zM0 50l5-9-5-5-5 5zM-50 0l9 5 5-5-5-5zM50 0l-9 5-5-5 5-5zM-25-25l-7-3-1 5 5 3zM25-25l7-3 1 5-5 3zM-25 25l-7 3-1-5 5-3zM25 25l7 3 1-5-5-3z" className="seat-tip" />}</>
    )}
  </svg>
);

const REASON = { ok: '', unknown: '', maxed: 'Highest rank reached', points: 'No skill points left' } as const;
function reason(classId: number, skills: Readonly<Record<string, number>>, node: SkillNode, state: ReturnType<typeof canAllocateSkill>): string {
  if (state === 'gate') return `Spend ${count(SECTION_GATES[node.section]! - spentPoints(skills, classId, node.section), 'more point')} above to open`;
  if (state === 'path') return `Needs rank ${node.parentRank} of ${skillNode(classId, node.parent!)!.name}`;
  return REASON[state];
}

function NodeTip({ node, rect }: { node: SkillNode; rect: DOMRect }): ReactNode {
  const game = useGame();
  const ref = useRef<HTMLDivElement>(null);
  const { classId, level } = game.profile;
  const skills = game.profile.skills[classId]!;
  const rank = nodeRank(skills, node);
  const state = canAllocateSkill(game.profile, node.id);
  const k = skillOf(classId, node.slot);
  const why = reason(classId, skills, node, state);
  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    const right = rect.right + 14 + r.width < innerWidth - 8;
    const x = right ? rect.right + 14 : rect.left - r.width - 14;
    const y = Math.min(Math.max(innerHeight * 0.11, rect.top + rect.height / 2 - r.height * 0.4), innerHeight - r.height - 12);
    el.style.transform = `translate(${Math.round(Math.max(8, x))}px, ${Math.round(y)}px)`;
  }, [rect, node, game.version]);
  return (
    <div ref={ref} className="node-tip" role="tooltip" id="node-tip">
      <span className={`node-tip-icon ${node.kind}`}>{node.kind !== 'hub' ? <Glyph name={nodeGlyph(node)!} /> : <img src={slotIcon(classId, node.slot)} alt="" />}</span>
      <h3>{node.name}</h3>
      <p className="pills">
        <span>{node.kind === 'mod' ? 'Modifier' : node.kind === 'passive' ? 'Passive' : SLOT_NAMES[node.slot]}</span>{node.kind === 'hub' && k && <span>{typeName(k.dtype)}</span>}<span>Rank {rank}/{node.maxRank}</span>
      </p>
      {node.kind === 'hub' && <><ul>{skillLines(classId, node.slot, game.stats, CLASSES[classId]!.resource).map((l) => <li key={l}><Marked text={l} /></li>)}</ul><p><Marked text={skillBody(classId, node.slot, rank, game.stats)} /></p></>}
      {node.kind === 'mod' && <p>{skillText(node, rank, level)}</p>}
      {node.kind === 'passive' && <p>{rank > 0 ? <b>{skillText(node, rank, level)}</b> : 'Not learned yet.'}</p>}
      {node.kind !== 'mod' && rank < node.maxRank && (
        <div className="next"><Rule /><h4>Next rank</h4><p><Marked text={node.kind === 'hub' ? (k ? skillBody(classId, node.slot, rank + 1, game.stats) : skillText(node, rank + 1, level)) : skillText(node, rank + 1, level)} /></p></div>
      )}
      {why && <p className={state === 'maxed' ? 'why ok' : 'why'}>{why}</p>}
      {isGone(game.profile, node) && <p className="why">{NOT_BACK}</p>}
      <p className="card-hints">{state === 'ok' && <span><MouseGlyph button="left" />Learn</span>}{rank > node.freeRank && <span><MouseGlyph button="right" />Refund</span>}</p>
    </div>
  );
}

const ZOOM = { min: 0.4, start: 0.86, max: 1.5, step: 1.18 } as const;

export function SkillTree({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const keyOf = useKeyName();
  const p = game.profile;
  const { classId } = p;
  const skills = p.skills[classId]!;
  const nodes = SKILL_TREES[classId]!;
  const free = freeSkillPoints(p);
  const spent = spentPoints(skills, classId);
  const [tip, setTip] = useState<{ id: string; rect: DOMRect } | null>(null);
  const [asking, setAsking] = useState(false);
  const [shaken, setShaken] = useState<string | null>(null);
  const port = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  /** Pan in pixels from the centre of the port, and zoom. Lives outside React: a drag must not re-render the tree. */
  const view = useRef({ x: 0, y: 0, z: 1 });
  const grab = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const u = (): number => Math.min(innerHeight / 100, (innerWidth * 0.75) / 100);
  const apply = useCallback(() => {
    const v = view.current;
    const r = port.current!.getBoundingClientRect();
    const w = WORLD_W * u() * v.z;
    const h = WORLD_H * u() * v.z;
    // The tree may leave the middle of the screen, never the screen itself.
    const limX = Math.max(0, w / 2 - r.width * 0.2);
    const limY = Math.max(0, h / 2 - r.height * 0.3);
    v.x = Math.min(limX, Math.max(-limX, v.x));
    v.y = Math.min(limY, Math.max(-limY, v.y));
    world.current!.style.transform = `translate(${r.width / 2 + v.x - w / 2}px, ${r.height / 2 + v.y - h / 2}px) scale(${v.z})`;
  }, []);
  const lookAt = useCallback((n: SkillNode, z = view.current.z) => {
    view.current = { x: -n.x * UNIT_X * u() * z, y: -n.y * UNIT_Y * u() * z, z };
    apply();
  }, [apply]);
  const zoom = useCallback((factor: number, cx0 = 0, cy0 = 0) => {
    const v = view.current;
    const z = Math.min(ZOOM.max, Math.max(ZOOM.min, v.z * factor));
    const k = z / v.z;
    view.current = { z, x: cx0 - (cx0 - v.x) * k, y: cy0 - (cy0 - v.y) * k };
    setTip(null);
    apply();
  }, [apply]);

  // Start at the deepest open section; both hubs around it stay in view.
  useLayoutEffect(() => {
    let section = 0;
    while (section < SECTION_GATES.length - 1 && spentPoints(skills, classId, section + 1) >= SECTION_GATES[section + 1]!) section++;
    lookAt(nodes.find((n) => n.kind === 'hub' && n.section === section)!, ZOOM.start);
  // Only when the tree itself changes, not with every point.
  }, [classId, lookAt]);
  useLayoutEffect(() => {
    const el = port.current!;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(ZOOM.step ** -Math.sign(e.deltaY), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    addEventListener('resize', apply);
    return () => { el.removeEventListener('wheel', onWheel); removeEventListener('resize', apply); };
  }, [zoom, apply]);

  const onDown = (e: PointerEvent): void => { if (e.button === 0 || e.button === 1) grab.current = { x: e.clientX, y: e.clientY, moved: false }; };
  const onMove = (e: PointerEvent): void => {
    const g = grab.current;
    if (!g) return;
    // Let go over a bar that lies on the tree: the port never heard of it.
    if (e.buttons === 0) return onUp();
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) return;
    if (!g.moved) { g.moved = true; port.current!.setPointerCapture(e.pointerId); port.current!.classList.add('dragging'); setTip(null); }
    view.current.x += e.clientX - g.x;
    view.current.y += e.clientY - g.y;
    g.x = e.clientX;
    g.y = e.clientY;
    apply();
  };
  const onUp = (): void => { grab.current = null; port.current!.classList.remove('dragging'); };

  const learn = (n: SkillNode): void => { if (!game.allocateSkill(n.id)) { setShaken(n.id); } };
  const reveal = (el: HTMLElement, n: SkillNode): void => {
    const r = el.getBoundingClientRect();
    const box = port.current!.getBoundingClientRect();
    const pad = r.width;
    if (r.left < box.left + pad || r.right > box.right - pad || r.top < box.top + pad || r.bottom > box.bottom - pad * 2) lookAt(n);
    setTip({ id: n.id, rect: el.getBoundingClientRect() });
  };
  const wires = useMemo(() => <Wires classId={classId} skills={{ ...skills }} />, [classId, game.version]);
  const tipNode = tip ? skillNode(classId, tip.id) : null;
  return (
      <TreeScreen active="skills" onClose={onClose}>
        <div
          ref={port} className="port" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          onKeyDown={(e) => { if (e.key === '+' || e.key === '=') zoom(ZOOM.step); else if (e.key === '-') zoom(1 / ZOOM.step); else if (e.key === '0') zoom(ZOOM.min / view.current.z); }}
        >
          <div ref={world} className="world" role="group" aria-label="Skills" style={{ width: `calc(${WORLD_W} * var(--u))`, height: `calc(${WORLD_H} * var(--u))` }}>
            {wires}
            {nodes.map((n) => {
              const rank = nodeRank(skills, n);
              const state = canAllocateSkill(p, n.id);
              const gone = isGone(p, n);
              const closed = gone || (state === 'gate' && rank === n.freeRank);
              const missing = SECTION_GATES[n.section]! - spentPoints(skills, classId, n.section);
              return (
                <button
                  key={n.id} type="button" className={cx('node', n.kind, rank > 0 && !closed && 'on', state === 'ok' && 'open', closed && 'closed', shaken === n.id && 'no')}
                  style={{ left: `calc(${wx(n)} * var(--u))`, top: `calc(${wy(n)} * var(--u))` }}
                  aria-describedby={tip?.id === n.id ? 'node-tip' : undefined} aria-label={`${n.name}, rank ${rank} of ${n.maxRank}${reason(classId, skills, n, state) && `. ${reason(classId, skills, n, state)}`}${gone ? `. ${NOT_BACK}` : ''}`}
                  onPointerEnter={(e) => { if (!grab.current?.moved) setTip({ id: n.id, rect: e.currentTarget.getBoundingClientRect() }); }} onPointerLeave={() => setTip(null)}
                  onFocus={(e) => { if (keyFocus(e.currentTarget)) reveal(e.currentTarget, n); }} onBlur={() => setTip(null)}
                  onClick={() => learn(n)} onContextMenu={(e) => { e.preventDefault(); game.refundSkill(n.id); }}
                  onKeyDown={(e) => { if (e.key === 'Backspace' || e.key === 'Delete') game.refundSkill(n.id); }} onAnimationEnd={() => setShaken(null)}
                >
                  <Seat kind={n.kind} />
                  {n.kind !== 'passive' && <img src={slotIcon(classId, n.slot)} alt="" draggable={false} />}
                  {n.kind !== 'hub' && <Glyph name={nodeGlyph(n)!} />}
                  {n.maxRank > 1 && <span className="rank"><b>{rank}</b>/{n.maxRank}</span>}
                  {n.kind === 'hub' && closed && !gone && missing > 0 && <span className="gate"><Glyph name="lock" />{count(missing, 'point')}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <PointsCard spent={spent} free={free} what="Available Points" />
        <div className="zoom" role="group" aria-label="Zoom">
          <Btn glyph="plus" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(ZOOM.step)} /><Btn glyph="minus" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / ZOOM.step)} />
        </div>
        <div className="assign">
          <h3>Skill Keys</h3>
          <ul>{[Slot.Basic, Slot.Core, Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Swap, Slot.Evade].map((slot) => {
            const name = skillOf(classId, slot)?.name ?? skillNode(classId, 'evade')!.name;
            const button = !game.onPad && mouseFor(game.profile.settings.mouse, SLOT_KEYS[slot]!);
            return (
              <li key={slot} title={name} className={p.strength & (1 << slot) ? undefined : 'gone'}><img src={slotIcon(classId, slot)} alt={name} />{button ? <MouseGlyph button={button} /> : <Cap name={keyOf(SLOT_KEYS[slot]!) || '–'} />}</li>
            );
          })}</ul>
        </div>
        <footer className="bottombar"><Btn kind="blood" disabled={spent === 0} onClick={() => setAsking(true)}>Refund All</Btn></footer>
        {tip && tipNode && <NodeTip node={tipNode} rect={tip.rect} />}
        {asking && <Confirm title="Unlearn" text={`Take back ${count(spent, 'point')} of the ${CLASSES[classId]!.name}? Refunds are free.`} yes="Refund all" onNo={() => setAsking(false)} onYes={() => { setAsking(false); game.resetSkills(); }} />}
      </TreeScreen>
  );
}
