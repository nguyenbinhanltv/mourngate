import { useState, type ReactNode } from 'react';
import { Btn } from './ui';

/** Address of the game without what stands behind it. */
export const page = (): string => location.origin + location.pathname;

/**
 * Copies a line of text, or several. Where the browser does not allow that, as in a frame on another site, the text itself takes
 * the place of the button, already selected. An `input` would glue its lines together.
 */
export function CopyLine({ line, className, children }: { line: string; className?: string; children: ReactNode }): ReactNode {
  const [state, setState] = useState<'ready' | 'done' | 'by-hand'>('ready');
  const copy = (): void => void (navigator.clipboard?.writeText(line) ?? Promise.reject(new Error('no clipboard'))).then(() => setState('done'), () => setState('by-hand'));
  if (state === 'by-hand') {
    return <label className="by-hand"><span>Copy this line</span><textarea rows={1} wrap="off" readOnly value={line} ref={(e) => { e?.focus(); e?.select(); }} onFocus={(e) => e.currentTarget.select()} /></label>;
  }
  const done = state === 'done';
  // A status inside the button would leave the button without a name, so the word for a screen reader stands beside it.
  return <><Btn className={className} onClick={copy}>{done ? 'Copied' : children}</Btn><span className="sr" role="status">{done && 'Copied'}</span></>;
}
