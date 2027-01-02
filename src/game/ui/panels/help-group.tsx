import type { ReactNode } from 'react';
import type { GameSettings } from '../../api';
import { Slider, Toggle } from './ui';

/** What makes the game easier to play, each thing for itself. Nobody is asked why, and nothing is taken away for it. */
export function HelpGroup({ settings: s, set }: { settings: GameSettings; set: (patch: Partial<GameSettings>) => void }): ReactNode {
  return (
    <>
      <h3>Help</h3>
      <p className="form-note">It costs no reward. The first four rest in the daily descent.</p>
      <Slider label="Speed of the game" value={s.gameSpeed} min={0.7} onChange={(gameSpeed) => set({ gameSpeed })} />
      <Slider label="Damage taken" value={s.damageTaken} min={0.4} onChange={(damageTaken) => set({ damageTaken })} />
      <Toggle label="Potions drink themselves" hint="When your life falls under a third." value={s.selfPotion} onChange={(selfPotion) => set({ selfPotion })} />
      <Toggle label="Aim leans to the nearest foe" hint="With mouse or keys, when a blow would meet nobody." value={s.aimLeans} onChange={(aimLeans) => set({ aimLeans })} />
      <Toggle label="Attack with one press" hint={s.wasd ? 'The basic skill goes on by itself. The next press ends it.' : 'One click on an enemy is enough. The next click ends it.'} value={s.attackStays} onChange={(attackStays) => set({ attackStays })} />
      <Toggle label="Loot names with one press" hint="They stay until the next press." value={s.namesStay} onChange={(namesStay) => set({ namesStay })} />
    </>
  );
}
