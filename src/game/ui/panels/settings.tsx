import { useEffect, useState, type ReactNode } from 'react';
import type { GameSettings } from '../../api';
import { Rarity, RARITY_NAMES } from '../../core/ids';
import { ACTIONS, bind, isFree, keyFor, keyName, keyOfEvent, keysFor, type Action } from '../../core/keys';
import { useGame } from '../use-game';
import { Glyph, MouseGlyph, Rail } from './art';
import { Preview } from './preview';
import { Btn, Choice, CloseBtn, Confirm, CUE, cx, Key, Slider, Strip, Tabs, Toggle, useEscape, useKeyName } from './ui';

const QUALITY = [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] as const;
const FILTER = [[Rarity.Common, 'Everything'], [Rarity.Magic, RARITY_NAMES[Rarity.Magic]], [Rarity.Rare, RARITY_NAMES[Rarity.Rare]], [Rarity.Legendary, RARITY_NAMES[Rarity.Legendary]]] as const;
const WARNINGS = [['ember', 'Ember'], ['clear', 'Yellow and blue']] as const;
const WALK = ['up', 'left', 'down', 'right'] as const;
const BACKEND = { webgpu: 'WebGPU', webgl2: 'WebGL 2', pending: 'starting' } as const;

export function SettingsPanel({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const s = game.profile.settings;
  const set = (patch: Partial<GameSettings>): void => game.setSettings(patch);
  const [asking, setAsking] = useState(false);
  const keyOf = useKeyName();
  return (
    <Sheet title="Settings" active="settings" onClose={onClose} wide>
      <div className="form-col">
        <h3>Sound</h3>
        <Slider label="Everything" value={s.master} disabled={s.muted} onChange={(master) => set({ master })} />
        <Slider label="Effects" value={s.sfx} disabled={s.muted} onChange={(sfx) => set({ sfx })} />
        <Slider label="Music" value={s.music} disabled={s.muted} onChange={(music) => set({ music })} />
        <Slider label="Surroundings" value={s.ambience} disabled={s.muted} onChange={(ambience) => set({ ambience })} />
        <Toggle label="Mute" value={s.muted} onChange={(muted) => set({ muted })} />
        <h3>Play</h3>
        <Toggle label={`Move with ${WALK.map((a) => keyOf(a) || '–').join(' ')}`} hint="Off: the left mouse button moves and attacks." value={s.wasd} onChange={(wasd) => set({ wasd })} />
        <Toggle label="Attack with one press" hint={s.wasd ? 'The basic skill goes on by itself. The next press ends it.' : 'One click on an enemy is enough. The next click ends it.'} value={s.attackStays} onChange={(attackStays) => set({ attackStays })} />
        <Toggle label="Loot names with one press" hint="They stay until the next press." value={s.namesStay} onChange={(namesStay) => set({ namesStay })} />
        <Choice label="Show loot" value={game.profile.lootFilter} options={FILTER} onChange={(r) => game.setLootFilter(r)} />
        <div className="row last"><span>Saved game<small>Renderer: {BACKEND[game.backend]} · <a href="/licenses.md" target="_blank" rel="noopener" title="Opens in a new tab">Licences</a></small></span><Btn onClick={() => setAsking(true)}>Erase</Btn></div>
      </div>
      <div className="form-col">
        <h3>Picture</h3>
        <Choice label="Quality" value={s.quality} options={QUALITY} onChange={(quality) => set({ quality })} />
        <Slider label="Screen shake" value={s.shake} onChange={(shake) => set({ shake })} />
        <Slider label="Flashes" hint="Lightning, bursts of light and everything that pulses." value={s.flashes} min={0.15} onChange={(flashes) => set({ flashes })} />
        <Choice label="Warning colours" value={s.warnings} options={WARNINGS} onChange={(warnings) => set({ warnings })} />
        <Toggle label="Damage numbers" value={s.damageNumbers} onChange={(damageNumbers) => set({ damageNumbers })} />
        <Slider label="Size of the numbers" value={s.numberScale} min={0.7} max={1.6} disabled={!s.damageNumbers} onChange={(numberScale) => set({ numberScale })} />
        <Preview settings={s} />
      </div>
      {asking && <Confirm title="Erase the saved game" text="Both heroes, every item in bags and reliquary, and all progress will be gone. This cannot be undone." yes="Erase everything" onNo={() => setAsking(false)} onYes={() => { setAsking(false); game.resetSave(); }} />}
    </Sheet>
  );
}

function Sheet({ title, active, onClose, wide, children }: { title: string; active: 'settings' | 'help'; onClose: () => void; wide?: boolean; children: ReactNode }): ReactNode {
  const game = useGame();
  return (
    <div className="veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className={cx('dialog form', wide && 'wide')} role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <Rail className="dialog-rail" />
        <Strip id="sheet-title">{title}</Strip>
        <CloseBtn onClose={onClose} />
        <Tabs label="Menu" active={active} onSelect={(id) => game.openPanel(id)} tabs={[{ id: 'settings', label: 'Settings' }, { id: 'help', label: 'Controls' }]} />
        <div className="form-in">{children}</div>
      </section>
    </div>
  );
}

const PadKey = ({ children, tone }: { children: ReactNode; tone?: string }): ReactNode => <kbd className="pad" data-tone={tone}>{children}</kbd>;
/** What the page of controls calls an action when it tells what has changed, and a screen reader its key. */
const ACTION_NAMES: Readonly<Record<Action, string>> = {
  up: 'Walk up', left: 'Walk left', down: 'Walk down', right: 'Walk right', evade: 'Evade', basic: 'Basic skill', stand: 'Strike in place', core: 'Core skill',
  tactical: 'Tactical skill', guard: 'Defensive skill', ultimate: 'Ultimate', swap: 'Change stance', potion: 'Drink a potion',
  interact: 'Talk, open, take', labels: 'Show loot names', map: 'Map', character: 'Character', skills: 'Skill tree', paragon: 'Litany', help: 'Controls',
};

type Cell = ReactNode;
type Row = readonly [action: string, keys: Cell, pad: Cell];
type Controls = readonly (readonly [group: string, rows: readonly Row[]])[];
/** The same table as core/input.ts. With W A S D the left button only strikes; without, it also walks and takes. `pick` draws the keys the player may change. */
const controls = ({ wasd, attackStays, namesStay }: GameSettings, pick: (action: Action) => Cell): Controls => {
  const row = (action: Action, pad: Cell, before?: Cell, after?: Cell): Row => [ACTION_NAMES[action], <>{before}{pick(action)}{after}</>, pad];
  return [
    ['Move', [
      ['Walk', wasd ? WALK.map(pick) : <><span>hold</span><MouseGlyph button="left" /></>, <PadKey>L stick</PadKey>],
      ['Aim', 'Mouse', <PadKey>R stick</PadKey>],
      row('evade', <PadKey>RB</PadKey>),
      ['Zoom', <MouseGlyph button="wheel" />, null],
    ]],
    ['Fight', [
      row('basic', <PadKey tone="a">A</PadKey>, <MouseGlyph button="left" />, attackStays && <span>on, off</span>),
      row('stand', null, <span>hold</span>),
      row('core', <PadKey tone="x">X</PadKey>, <MouseGlyph button="right" />),
      row('tactical', <PadKey>LB</PadKey>),
      row('guard', <PadKey tone="b">B</PadKey>),
      row('ultimate', <PadKey tone="y">Y</PadKey>),
      row('swap', <PadKey>LT</PadKey>),
      row('potion', <PadKey>Up</PadKey>),
    ]],
    ['World', [
      row('interact', <PadKey>Down</PadKey>, null, wasd ? null : <><span>or</span><MouseGlyph button="left" /></>),
      row('labels', null, !namesStay && <span>hold</span>, namesStay && <span>on, off</span>),
      row('map', <PadKey>Back</PadKey>),
    ]],
    ['Panels', [
      row('character', <PadKey>Right</PadKey>),
      row('skills', <PadKey>Left</PadKey>),
      row('paragon', null),
      row('help', null),
      ['Pause', <Key>Esc</Key>, <PadKey>Start</PadKey>],
    ]],
    ['In a panel', [
      ['Move the focus', <><Key>Tab</Key><span>or arrows</span></>, <PadKey>D-pad</PadKey>],
      ['Choose', <Key>Enter</Key>, <PadKey tone="a">A</PadKey>],
      ['Next panel', null, <><PadKey>LB</PadKey><PadKey>RB</PadKey></>],
      ['Close', <Key>Esc</Key>, <PadKey tone="b">B</PadKey>],
    ]],
    ['Items', [
      ['Equip or move', <><MouseGlyph button="right" /><Key>E</Key></>, <PadKey tone="x">X</PadKey>],
      ['Details', <><MouseGlyph button="left" /><Key>Enter</Key></>, <PadKey tone="a">A</PadKey>],
      ['Lock', <Key>L</Key>, <PadKey tone="y">Y</PadKey>],
      ['Drop', <><Key>Delete</Key><span>or drag out</span></>, null],
    ]],
  ];
};

const HOW = 'Choose a key to change it.';

export function HelpPanel({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const { keys } = game.profile.settings;
  const [waiting, setWaiting] = useState<Action | null>(null);
  const [note, setNote] = useState(HOW);
  useEscape(waiting ? () => setWaiting(null) : null);
  useEffect(() => {
    if (!waiting) return;
    const stop = (e: Event): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Before the focus scope and core/input.ts: whatever is pressed now is the answer.
    const onKey = (e: KeyboardEvent): void => {
      stop(e);
      if (e.repeat) return;
      const key = e.code === 'Backspace' ? '' : keyOfEvent(e.code);
      if (key && !isFree(key)) {
        game.playUi(CUE.denied);
        setNote('That key is taken by the browser or by the panels. Try another one.');
        return;
      }
      const next = bind(keys, waiting, key);
      const other = ACTIONS.find((a) => a !== waiting && keyFor(next, a) !== keyFor(keys, a));
      const tell = (a: Action): string => { const k = keyFor(next, a); return `${ACTION_NAMES[a]}: ${k ? keyName(k) : 'no key'}.`; };
      game.playUi(CUE.click);
      game.setSettings({ keys: next });
      setNote(other ? `${tell(waiting)} ${tell(other)}` : tell(waiting));
      setWaiting(null);
      // Firefox clicks the button in focus when Space comes up again.
      addEventListener('keyup', stop, { capture: true, once: true });
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [waiting, keys, game]);
  const pick = (action: Action): ReactNode => {
    const [first = '', ...more] = keyFor(keys, action) ? keysFor(keys, action) : ['', ...keysFor(keys, action)];
    const open = waiting === action;
    return (
      <span key={action} className="pick">
        <button
          type="button" className={cx('key', !first && 'none', open && 'open')} aria-label={`${ACTION_NAMES[action]}: ${open ? 'press a key' : first ? keyName(first) : 'no key'}`}
          onClick={(e) => { e.currentTarget.focus(); game.playUi(CUE.click); setNote(HOW); setWaiting(open ? null : action); }} onBlur={() => setWaiting((w) => (w === action ? null : w))}
        >{open ? '…' : first ? keyName(first) : '+'}</button>
        {more.map((k) => <Key key={k}>{keyName(k)}</Key>)}
      </span>
    );
  };
  return (
    <Sheet title="Controls" active="help" onClose={onClose}>
      <div className="controls" tabIndex={0} role="region" aria-label="All controls">
        {controls(game.profile.settings, pick).map(([group, rows]) => (
          <table key={group}>
            <thead><tr><th scope="col">{group}</th><th scope="col"><span className="sr">Keyboard and mouse</span></th><th scope="col"><Glyph name="pad" /><span className="sr">Gamepad</span></th></tr></thead>
            <tbody>{rows.map(([action, cell, pad]) => <tr key={action}><th scope="row">{action}</th><td>{cell}</td><td>{pad}</td></tr>)}</tbody>
          </table>
        ))}
      </div>
      <div className="controls-foot">
        <p role="status">{waiting && note === HOW ? <>Press the new key for <b>{ACTION_NAMES[waiting]}</b>. <Key>Esc</Key> leaves it, <Key>Backspace</Key> takes it away.</> : note}</p>
        <Btn disabled={Object.keys(keys).length === 0} onClick={() => { game.setSettings({ keys: {} }); setNote('Every key is back in its place.'); }}>Reset keys</Btn>
      </div>
    </Sheet>
  );
}
