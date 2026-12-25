import { useState, type ReactNode } from 'react';
import type { GameSettings } from '../../api';
import { Rarity, RARITY_NAMES } from '../../core/ids';
import { useGame } from '../use-game';
import { Glyph, MouseGlyph, Rail } from './art';
import { Preview } from './preview';
import { Btn, Choice, CloseBtn, Confirm, cx, Key, Slider, Strip, Tabs, Toggle } from './ui';

const QUALITY = [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] as const;
const FILTER = [[Rarity.Common, 'Everything'], [Rarity.Magic, RARITY_NAMES[Rarity.Magic]], [Rarity.Rare, RARITY_NAMES[Rarity.Rare]], [Rarity.Legendary, RARITY_NAMES[Rarity.Legendary]]] as const;
const WARNINGS = [['ember', 'Ember'], ['clear', 'Yellow and blue']] as const;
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
        <Toggle label="Move with W A S D" hint="Off: the left mouse button moves and attacks." value={s.wasd} onChange={(wasd) => set({ wasd })} />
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
type Keys = ReactNode;
type Controls = readonly (readonly [group: string, readonly (readonly [action: string, keys: Keys, pad: Keys])[]])[];
/** The same table as core/input.ts. With W A S D the left button only strikes; without, it also walks and takes. */
const controls = (wasd: boolean): Controls => [
  ['Move', [
    ['Walk', wasd ? <><Key>W</Key><Key>A</Key><Key>S</Key><Key>D</Key></> : <><span>hold</span><MouseGlyph button="left" /></>, <PadKey>L stick</PadKey>],
    ['Aim', 'Mouse', <PadKey>R stick</PadKey>],
    ['Evade', <Key>Space</Key>, <PadKey>RB</PadKey>],
    ['Zoom', <MouseGlyph button="wheel" />, null],
  ]],
  ['Fight', [
    ['Basic skill', <MouseGlyph button="left" />, <PadKey tone="a">A</PadKey>],
    ['Strike in place', <><span>hold</span><Key>Shift</Key></>, null],
    ['Core skill', <MouseGlyph button="right" />, <PadKey tone="x">X</PadKey>],
    ['Tactical skill', <Key>Q</Key>, <PadKey>LB</PadKey>],
    ['Defensive skill', <Key>E</Key>, <PadKey tone="b">B</PadKey>],
    ['Ultimate', <Key>R</Key>, <PadKey tone="y">Y</PadKey>],
    ['Change stance', <Key>X</Key>, <PadKey>LT</PadKey>],
    ['Drink a potion', <Key>F</Key>, <PadKey>Up</PadKey>],
  ]],
  ['World', [
    ['Talk, open, take', wasd ? <Key>G</Key> : <><Key>G</Key><span>or</span><MouseGlyph button="left" /></>, <PadKey>Down</PadKey>],
    ['Show loot names', <><span>hold</span><Key>Alt</Key></>, null],
    ['Map', <><Key>Tab</Key><Key>M</Key></>, <PadKey>Back</PadKey>],
  ]],
  ['Panels', [
    ['Character', <><Key>C</Key><Key>I</Key></>, <PadKey>Right</PadKey>],
    ['Skill tree', <Key>K</Key>, <PadKey>Left</PadKey>],
    ['Litany', <Key>P</Key>, null],
    ['Controls', <Key>H</Key>, null],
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

export function HelpPanel({ onClose }: { onClose: () => void }): ReactNode {
  const { wasd } = useGame().profile.settings;
  return (
    <Sheet title="Controls" active="help" onClose={onClose}>
      <div className="controls" tabIndex={0} role="region" aria-label="All controls">
        {controls(wasd).map(([group, rows]) => (
          <table key={group}>
            <thead><tr><th scope="col">{group}</th><th scope="col"><span className="sr">Keyboard and mouse</span></th><th scope="col"><Glyph name="pad" /><span className="sr">Gamepad</span></th></tr></thead>
            <tbody>{rows.map(([action, keys, pad]) => <tr key={action}><th scope="row">{action}</th><td>{keys}</td><td>{pad}</td></tr>)}</tbody>
          </table>
        ))}
      </div>
    </Sheet>
  );
}
