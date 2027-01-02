import { useState, type ReactNode } from 'react';
import { WORDS, WORDS_KEPT, type About, type Facts } from '@/contracts/server';
import { TIERS } from '../../systems/tiers';
import { factsOf, fits, plainWords, sendWord, type Fate } from '../../word';
import { useGame } from '../use-game';
import { Rail } from './art';
import { CopyLine } from './copy-line';
import { ROAD_NAMES, YARD_NAME } from './run-text';
import { Btn, Choice, CLASSES, CloseBtn, int, Strip, Toggle, useEscape, useFocusScope } from './ui';

const KINDS = [['broken', 'broken'], ['unfair', 'unfair'], ['good', 'good']] as const;
const RENDERERS: Readonly<Record<Facts['renderer'], string>> = { webgpu: 'WebGPU', webgl2: 'WebGL 2' };

/** Every fact in words, as the player sees it before he sends it. */
export function factLines(f: Facts): readonly (readonly [name: string, text: string])[] {
  const minutes = f.minutes === 0 ? 'less than a minute' : f.minutes === 1 ? '1 minute' : `${int(f.minutes)} minutes`;
  return [
    ['Run', `${f.run === 'yard' ? YARD_NAME : ROAD_NAMES[f.run]}, ${TIERS[f.tier]?.name}, ${minutes}`],
    ['Hero', `${CLASSES.find((c) => c.name.toLowerCase() === f.hero)?.name}, level ${f.level}`],
    ['Struck down by', f.killer || 'nobody'],
    ['Picture', `${RENDERERS[f.renderer]}, ${f.screen}, ${f.fps} frames a second`],
    ['Release', f.build],
    ['Learned', f.skills || 'nothing yet'],
  ];
}

const OUTCOME: Readonly<Record<Exclude<Fate, 'sent'>, string>> = {
  late: 'Many voices reached the ringer this hour. Your words are still here: try again later, or copy them.',
  lost: 'It did not get through. Your words are still here: try again, or copy them.',
};

/** What he wrote and did not send: the page may be closed by a button that was not meant. */
const draft: { about: About | ''; words: string } = { about: '', words: '' };

/** "Tell the ringer": a page in front of the pause menu, the fall or the end of a run, which wait behind it. */
export function WordPage({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const ref = useFocusScope<HTMLDivElement>();
  useEscape(onClose);
  const [facts] = useState(() => factsOf(game));
  const [withFacts, setWithFacts] = useState(true);
  const [about, setAbout] = useState(draft.about);
  const [text, setText] = useState(draft.words);
  const [state, setState] = useState<'writing' | 'sending' | Fate>('writing');
  const words = plainWords(text);
  const ready = about !== '' && fits(words);
  const lines = factLines(facts);
  const write = (v: string): void => { draft.words = v; setText(v); };
  const choose = (v: About | ''): void => { draft.about = v; setAbout(v); };
  const send = async (): Promise<void> => {
    if (!ready || state === 'sending') return;
    setState('sending');
    const fate = await sendWord({ about, words, facts: withFacts ? facts : null });
    if (fate === 'sent') draft.words = draft.about = '';
    setState(fate);
  };
  const missing = about === '' ? 'Choose one of the three.' : words.length < WORDS.min ? 'A few words more.' : `${int(words.length)} of ${int(WORDS.max)} letters`;
  const failed = state === 'late' || state === 'lost';
  return (
    // A click beside the page must not take the focus out of it: the next letters would be keys of the fight.
    <div className="veil veil-top" onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }}>
      {/* Nothing that is typed here may reach the fight: core/input.ts listens to the window. Esc is heard before. */}
      <div ref={ref} className="dialog word" role="dialog" aria-modal="true" aria-labelledby="word-title" tabIndex={-1} data-scope onKeyDown={(e) => e.stopPropagation()}>
        <Rail className="dialog-rail" />
        <Strip id="word-title">Tell the ringer</Strip>
        <CloseBtn onClose={onClose} />
        {state === 'sent' ? (
          <>
            <p role="status">The ringer has heard you. Thank you.</p>
            <div className="word-foot"><Btn kind="blood" onClick={onClose}>Close</Btn></div>
          </>
        ) : (
          <>
            <Choice<About | ''> label="Something is" value={about} options={KINDS} onChange={choose} />
            <textarea
              data-autofocus data-own-arrows aria-label="Your words" placeholder="What happened, and where?" maxLength={WORDS.max} rows={6} value={text} readOnly={state === 'sending'}
              onChange={(e) => write(e.target.value)} onContextMenu={(e) => e.stopPropagation()}
            />
            <Toggle label="Send these facts along" value={withFacts} onChange={setWithFacts} />
            <dl className="word-facts" tabIndex={0} aria-label="The facts" data-off={!withFacts || undefined}>{lines.map(([name, fact]) => <div key={name}><dt>{name}</dt><dd>{fact}</dd></div>)}</dl>
            <p className="word-kept">Only this and the day are kept: no name, no address. After {WORDS_KEPT} days it is deleted.</p>
            <div className="word-foot">
              <p role="status">{state === 'sending' ? 'On its way.' : failed ? OUTCOME[state] : missing}</p>
              {failed && <CopyLine line={[words, ...(withFacts ? lines.map(([name, fact]) => `${name}: ${fact}`) : [])].join('\n')}>Copy</CopyLine>}
              <Btn kind="blood" disabled={!ready || state === 'sending'} onClick={() => void send()}>{failed ? 'Send again' : 'Send'}</Btn>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
