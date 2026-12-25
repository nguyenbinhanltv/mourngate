import { EnemyType } from '../core/ids';

/** What happens on the screen, and what he says to it. */
export interface BossLine { seen: string; said: string }
export interface BossWords {
  /** Glyph on his card and on the banner of his fall. */
  mark: string;
  /** Over his name when he rises. */
  kicker: string;
  /** By phase; the last one is for his rage at the end. The first phase has none. */
  phases: readonly [null, BossLine, BossLine, BossLine];
  fallen: { kicker: string; title: string };
  /** The entry of the tracker: its title, the way to him, and what to do once he stands there. */
  goal: { title: string; way: string; fight: string };
  /** Lines without an event on the screen. Osmund speaks these with his voice alone. */
  intro?: string;
  bound?: string;
  death?: string;
  triumph?: string;
}

/** Everything the interface says about a great enemy, by EnemyType. */
export const BOSS_WORDS: Readonly<Record<number, BossWords>> = {
  [EnemyType.Boss]: {
    mark: 'boss',
    kicker: 'The water remembers its choir',
    phases: [
      null,
      { seen: 'The bell splits. Fire climbs through the cracks.', said: 'You broke the bell. Now hear what it was keeping in.' },
      { seen: 'He kneels, and the water begins to burn.', said: 'Kneel with me. The water knows the rest of the hymn.' },
      { seen: 'The nave shakes. He will not end the hymn alone.', said: 'One last verse, and all of us will drown in it.' },
    ],
    fallen: { kicker: 'The last note fades', title: 'The Cantor is silent' },
    goal: { title: 'End the Hymn', way: 'Descend to the drowned singer', fight: 'Break the bell in his chest' },
  },
  [EnemyType.Wright]: {
    mark: 'coffin',
    kicker: 'He has your measure',
    phases: [
      null,
      { seen: 'The lid splits. Candlelight leaks through.', said: 'Too long for the box. I will take off the ends.' },
      { seen: 'Hot wax runs down every seam.', said: 'Then the last one is mine. Lie down beside me.' },
      { seen: 'He stops measuring.', said: 'No more measuring. Any length will do.' },
    ],
    fallen: { kicker: 'The lid is closed', title: 'The Coffinwright rests' },
    goal: { title: 'Close the Last Box', way: 'Descend to the blind joiner', fight: 'Lay him in his own coffin' },
    intro: 'Stand still. I measure by the sound of your feet.',
    bound: 'That is my own cord.',
    death: 'It fits.',
    triumph: 'A good fit.',
  },
};
