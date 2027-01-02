import { useRef, useState, type ReactNode } from 'react';
import { localDay } from '../../run-rules';
import type { Profile } from '../../systems/items';
import { readSaveFile, saveFileName, saveFileText, type Refusal } from '../../systems/save-file';
import { useGame } from '../use-game';
import { Btn, Confirm } from './ui';

const BACKEND = { webgpu: 'WebGPU', webgl2: 'WebGL 2', pending: 'starting' } as const;
const REFUSED: Readonly<Record<Refusal, string>> = {
  large: 'That file is too large for a saved game.',
  damaged: 'That file cannot be read. It may be damaged.',
  foreign: 'That file is not a saved game of Mourngate.',
};
/** Safari reads the blob some time after the click. */
const LINK_LIFE = 20_000;

/** Hands a text to the browser as a file. Nothing leaves the computer. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), LINK_LIFE);
}

/** The heroes of the player: into a file, out of a file, or gone for good. */
export function SavedGame(): ReactNode {
  const game = useGame();
  const [asking, setAsking] = useState(false);
  /** Read from a file and waiting for the yes. */
  const [found, setFound] = useState<Profile | null>(null);
  const [word, setWord] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  const keep = (): void => {
    const name = saveFileName(game.profile, localDay());
    download(name, saveFileText(game.profile));
    setWord(`Downloading ${name}`);
  };
  const choose = (): void => {
    setWord('');
    // Browsers open the list of files for a click or a key. Not all of them count the button of a gamepad.
    if (navigator.userActivation?.isActive === false) return setWord('Your browser wants the mouse or Enter for this.');
    picker.current!.click();
  };
  const read = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const save = await readSaveFile(file);
    if (typeof save === 'string') setWord(REFUSED[save]);
    else setFound(save);
  };

  return (
    <>
      <div className="row last saved">
        <span>Saved game</span>
        <Btn onClick={keep}>Save to a file</Btn>
        <Btn onClick={choose}>Load a file</Btn>
        <Btn onClick={() => setAsking(true)}>Erase</Btn>
        <small role="status">{found ? '' : word}</small>
        {!word && <small>Renderer: {BACKEND[game.backend]} · <a href="/licenses.md" target="_blank" rel="noopener" title="Opens in a new tab">Licences</a></small>}
        {/* The same file may be chosen again after a refusal: without the empty value the browser reports no change. */}
        <input ref={picker} type="file" accept=".json,application/json" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {asking && <Confirm title="Erase the saved game" text="Both heroes, every item in bags and reliquary, and all progress will be gone. This cannot be undone." yes="Erase everything" onNo={() => setAsking(false)} onYes={() => { setAsking(false); game.resetSave(); }} />}
      {found && (
        <Confirm
          title="Load a saved game" yes="Load the file" onNo={() => setFound(null)} onYes={() => { setFound(null); game.loadSave(found); }}
          text={<>The heroes in this file are level {found.level} and replace yours, level {game.profile.level}, with all their items and progress. Your settings stay.<small role="status">{word}</small></>}
        >
          <Btn onClick={keep}>Save mine first</Btn>
        </Confirm>
      )}
    </>
  );
}
