import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { GameSettings } from '../../api';
import { Rarity, RARITY_NAMES } from '../../core/ids';
import {
  ACTIONS, bind, bindButton, bindMouse, buttonFor, isFree, isFreeButton, keyFor, keyName, keyOfEvent, keysFor, mouseButton, mouseFor, mouseName, PAD_ACTIONS, type Action, type KeyMap, type MouseButton,
} from '../../core/keys';
import { printOn, toneOf, type Print } from '../../core/pad-print';
import { useGame } from '../use-game';
import { Glyph, MouseGlyph, Rail } from './art';
import { Preview } from './preview';
import { Btn, Choice, CloseBtn, Confirm, CUE, cx, Key, PadKey, PadSign, Slider, Strip, Tabs, Toggle, useEscape, usePadAnswer } from './ui';

const QUALITY = [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] as const;
const FILTER = [[Rarity.Common, 'Everything'], [Rarity.Magic, RARITY_NAMES[Rarity.Magic]], [Rarity.Rare, RARITY_NAMES[Rarity.Rare]], [Rarity.Legendary, RARITY_NAMES[Rarity.Legendary]]] as const;
const WARNINGS = [['ember', 'Ember'], ['clear', 'Yellow and blue']] as const;
/** The four buttons under the right thumb tell the three kinds apart: the lowest, the right, the left and the upper one. */
const PRINT = [
  ['auto', 'Auto'], ['xbox', 'A B X Y'], ['playstation', ['Cross', 'Circle', 'Square', 'Triangle'].map((s) => <PadSign key={s} label={s} />)], ['nintendo', 'B A Y X'],
] as const;
const WALK = ['up', 'left', 'down', 'right'] as const;
const BACKEND = { webgpu: 'WebGPU', webgl2: 'WebGL 2', pending: 'starting' } as const;

export function SettingsPanel({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const s = game.profile.settings;
  const set = (patch: Partial<GameSettings>): void => game.setSettings(patch);
  const [asking, setAsking] = useState(false);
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
        <Toggle label={`Move with ${WALK.map((a) => keyName(keyFor(s.keys, a)) || '–').join(' ')}`} hint={`Off: the ${mouseName(mouseFor(s.mouse, 'basic') || 'left')} moves and attacks.`} value={s.wasd} onChange={(wasd) => set({ wasd })} />
        <Toggle label="Attack with one press" hint={s.wasd ? 'The basic skill goes on by itself. The next press ends it.' : 'One click on an enemy is enough. The next click ends it.'} value={s.attackStays} onChange={(attackStays) => set({ attackStays })} />
        <Toggle label="Loot names with one press" hint="They stay until the next press." value={s.namesStay} onChange={(namesStay) => set({ namesStay })} />
        <Choice label="Gamepad" value={s.padPrint} options={PRINT} onChange={(padPrint) => set({ padPrint })} />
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

/** What the page of controls calls an action when it tells what has changed, and a screen reader its key. */
const ACTION_NAMES: Readonly<Record<Action, string>> = {
  up: 'Walk up', left: 'Walk left', down: 'Walk down', right: 'Walk right', evade: 'Evade', basic: 'Basic skill', stand: 'Strike in place', core: 'Core skill',
  tactical: 'Tactical skill', guard: 'Defensive skill', ultimate: 'Ultimate', swap: 'Change stance', potion: 'Drink a potion',
  interact: 'Talk, open, take', labels: 'Show loot names', map: 'Map', character: 'Character', skills: 'Skill tree', paragon: 'Litany', help: 'Controls',
};

type Cell = ReactNode;
type Row = readonly [action: string, keys: Cell, pad: Cell];
type Controls = readonly (readonly [group: string, rows: readonly Row[]])[];
/** The same table as core/input.ts. With W A S D the button of the basic skill only strikes; without, it also walks and takes. `pick` and `pickPad` draw what the player may change. */
const controls = ({ wasd, attackStays, namesStay, mouse }: GameSettings, pick: (action: Action) => Cell, pickPad: (action: Action) => Cell): Controls => {
  const walks = <MouseGlyph button={mouseFor(mouse, 'basic') || 'left'} />;
  const row = (action: Action, before?: Cell, after?: Cell): Row => [ACTION_NAMES[action], <>{before}{pick(action)}{after}</>, PAD_ACTIONS.includes(action) && pickPad(action)];
  return [
    ['Move', [
      ['Walk', wasd ? WALK.map(pick) : <><span>hold</span>{walks}</>, <PadKey name="L stick" />],
      ['Aim', 'Mouse', <PadKey name="R stick" />],
      row('evade'),
      ['Zoom', <MouseGlyph button="middle" />, null],
    ]],
    ['Fight', [
      row('basic', null, attackStays && <span>on, off</span>),
      row('stand', <span>hold</span>),
      row('core'),
      row('tactical'),
      row('guard'),
      row('ultimate'),
      row('swap'),
      row('potion'),
    ]],
    ['World', [
      row('interact', null, wasd ? null : <><span>or</span>{walks}</>),
      row('labels', !namesStay && <span>hold</span>, namesStay && <span>on, off</span>),
      row('map'),
    ]],
    ['Panels', [
      row('character'),
      row('skills'),
      row('paragon'),
      row('help'),
      ['Pause', <Key>Esc</Key>, <PadKey name="Start" />],
    ]],
    ['In a panel', [
      ['Move the focus', <><Key>Tab</Key><span>or arrows</span></>, <PadKey name="D-pad" />],
      ['Choose', <Key>Enter</Key>, <PadKey name="A" />],
      ['Next panel', null, <><PadKey name="LB" /><PadKey name="RB" /></>],
      ['Close', <Key>Esc</Key>, <PadKey name="B" />],
    ]],
    ['Items', [
      ['Equip or move', <><MouseGlyph button="right" /><Key>E</Key></>, <PadKey name="X" />],
      ['Details', <><MouseGlyph button="left" /><Key>Enter</Key></>, <PadKey name="A" />],
      ['Lock', <Key>L</Key>, <PadKey name="Y" />],
      ['Drop', <><Key>Delete</Key><span>or drag out</span></>, null],
    ]],
  ];
};

const HOW = 'Choose a key or a button to change it.';
/** What the name of a picker adds for a screen reader. */
const ON: Readonly<Record<Device, string>> = { keys: '', mouse: ' with the mouse', pad: ' on the gamepad' };
type Device = 'keys' | 'mouse' | 'pad';
/** How each of them is changed and what it is called. */
const DEVICES: Readonly<Record<Device, { bind: typeof bind; place: (map: KeyMap, action: Action) => string; name: (place: string, print: Print) => string; none: string }>> = {
  keys: { bind, place: keyFor, name: keyName, none: 'no key' },
  mouse: { bind: bindMouse, place: mouseFor, name: mouseName, none: 'no button of the mouse' },
  pad: { bind: bindButton, place: buttonFor, name: printOn, none: 'no button' },
};

export function HelpPanel({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const { keys, mouse, pad, wasd } = game.profile.settings;
  const [waiting, setWaiting] = useState<{ action: Action; device: Device } | null>(null);
  const [note, setNote] = useState(HOW);
  useEscape(waiting ? () => setWaiting(null) : null);
  const refuse = useCallback((why: string): void => {
    game.playUi(CUE.denied);
    setNote(why);
  }, [game]);
  /** Puts the action that waits on a key or a button, and says who had it before. */
  const answer = useCallback((place: string, device: Device): void => {
    if (!waiting) return;
    const { action } = waiting;
    const how = DEVICES[device];
    const old = game.profile.settings[device];
    const next = how.bind(old, action, place);
    if (device === 'mouse' && !wasd && !mouseFor(next, 'basic')) return refuse('The hero walks with the button of the basic skill. Put that on another button first.');
    const other = ACTIONS.find((a) => a !== action && how.place(next, a) !== how.place(old, a));
    const tell = (a: Action): string => { const at = how.place(next, a); return `${ACTION_NAMES[a]}: ${at ? how.name(at, game.print) : how.none}.`; };
    game.playUi(CUE.click);
    game.setSettings({ [device]: next });
    setNote(other ? `${tell(action)} ${tell(other)}` : tell(action));
    setWaiting(null);
  }, [waiting, game, wasd, refuse]);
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
      if (waiting.device === 'pad' && e.code !== 'Backspace') {
        if (e.code === 'Escape') setWaiting(null);
        else refuse('That is a key. Press a button of the gamepad.');
        return;
      }
      const key = e.code === 'Backspace' ? '' : keyOfEvent(e.code);
      if (key && !isFree(key)) return refuse('That key is taken by the browser or by the panels. Try another one.');
      // Backspace takes away what was chosen; a key is a key, also where a button of the mouse was.
      answer(key, key ? 'keys' : waiting.device);
      // Firefox clicks the button in focus when Space comes up again.
      addEventListener('keyup', stop, { capture: true, once: true });
    };
    // The mouse answers where a key does. Its left button is also how he leaves the choice, so it counts only for an action that lies on the mouse.
    const given = (e: MouseEvent): MouseButton | undefined => {
      const button = waiting.device === 'pad' ? undefined : mouseButton(e.button);
      return button === 'left' && waiting.device === 'keys' ? undefined : button;
    };
    const onPointer = (e: PointerEvent): void => { if (given(e)) e.stopImmediatePropagation(); };
    const onMouse = (e: MouseEvent): void => {
      const button = given(e);
      if (!button) return;
      stop(e);
      // What else comes of this press belongs to nobody: the click, the menu, and the way back to the last page.
      const over = new AbortController();
      // This one first: `stop` lets nobody hear after it.
      addEventListener('mouseup', () => setTimeout(() => over.abort()), { capture: true, once: true });
      for (const type of ['mouseup', 'click', 'auxclick', 'contextmenu'] as const) addEventListener(type, stop, { capture: true, signal: over.signal });
      answer(button, 'mouse');
    };
    const done = new AbortController();
    const o = { capture: true, signal: done.signal };
    addEventListener('keydown', onKey, o);
    addEventListener('pointerdown', onPointer, o);
    addEventListener('mousedown', onMouse, o);
    return () => done.abort();
  }, [waiting, answer, refuse]);
  const onButton = useCallback((button: string): void => {
    if (isFreeButton(button)) answer(button, 'pad');
    else setWaiting(null);
  }, [answer]);
  usePadAnswer(waiting?.device === 'pad' ? onButton : null);

  const picker = (action: Action, device: Device, place: string): ReactNode => {
    const open = waiting?.action === action && waiting.device === device;
    const how = DEVICES[device];
    const label = place && how.name(place, game.print);
    return (
      <button
        type="button" className={cx(device === 'keys' ? 'key' : device, !place && 'none', open && 'open')} style={{ color: device === 'pad' && !open ? toneOf(label, game.print) : undefined }}
        aria-label={`${ACTION_NAMES[action]}${ON[device]}: ${open ? `press a ${device === 'pad' ? 'button' : 'key or a button of the mouse'}` : label || how.none}`}
        onClick={(e) => { e.currentTarget.focus(); game.playUi(CUE.click); setNote(HOW); setWaiting(open ? null : { action, device }); }}
        onBlur={() => setWaiting((w) => (w?.action === action && w.device === device ? null : w))}
      >{open ? '…' : !label ? '+' : device === 'pad' ? <PadSign label={label} /> : device === 'mouse' ? <MouseGlyph button={place as MouseButton} /> : label}</button>
    );
  };
  const pick = (action: Action): ReactNode => {
    const [first = '', ...more] = keyFor(keys, action) ? keysFor(keys, action) : ['', ...keysFor(keys, action)];
    const button = mouseFor(mouse, action);
    return <span key={action} className="pick">{button && picker(action, 'mouse', button)}{picker(action, 'keys', first)}{more.map((k) => <Key key={k}>{keyName(k)}</Key>)}</span>;
  };
  const pickPad = (action: Action): ReactNode => <span className="pick">{picker(action, 'pad', buttonFor(pad, action))}</span>;
  const reset = (devices: readonly Device[], text: string, said: string): ReactNode => (
    <Btn disabled={devices.every((d) => Object.keys(game.profile.settings[d]).length === 0)} onClick={() => { game.setSettings(Object.fromEntries(devices.map((d) => [d, {}]))); setNote(said); }}>{text}</Btn>
  );
  return (
    <Sheet title="Controls" active="help" onClose={onClose}>
      <div className="controls" tabIndex={0} role="region" aria-label="All controls">
        {controls(game.profile.settings, pick, pickPad).map(([group, rows]) => (
          <table key={group}>
            <thead><tr><th scope="col">{group}</th><th scope="col"><span className="sr">Keyboard and mouse</span></th><th scope="col"><Glyph name="pad" /><span className="sr">Gamepad</span></th></tr></thead>
            <tbody>{rows.map(([action, cell, button]) => <tr key={action}><th scope="row">{action}</th><td>{cell}</td><td>{button}</td></tr>)}</tbody>
          </table>
        ))}
      </div>
      <div className="controls-foot">
        <p role="status">{waiting && note === HOW ? <>Press the new {waiting.device === 'pad' ? 'button' : 'key or mouse button'} for <b>{ACTION_NAMES[waiting.action]}</b>. {waiting.device === 'pad' && <><PadKey name="Start" /> or </>}<Key>Esc</Key> leaves it, <Key>Backspace</Key> takes it away.</> : note}</p>
        {reset(['keys', 'mouse'], 'Reset keys', 'Every key and every button of the mouse is back in its place.')}
        {reset(['pad'], 'Reset gamepad', 'Every button is back in its place.')}
      </div>
    </Sheet>
  );
}
