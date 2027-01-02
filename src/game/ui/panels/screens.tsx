import { useEffect, useState, type ReactNode } from 'react';
import { OWN_SERVER } from '../../core/portal';
import { localDay } from '../../run-rules';
import { keepsSaves } from '../../systems/save';
import { FULL } from '../../systems/strength';
import { TIERS } from '../../systems/tiers';
import { getIcon } from '../icons';
import { companyWords } from '../tally';
import { useGame } from '../use-game';
import { Glyph, Logo, Rail, Rule } from './art';
import { Effigy } from './item-art';
import { markNews } from './run-text';
import { skillOf } from './skill-text';
import { Btn, CLASSES, CUE, cx, Strip, useKeyName } from './ui';
import { WordPage } from './word';

const HINTS = [
  'An evade passes through any blow, if it starts in time. Strike back before the ring at your feet runs out, and you strike with full force.',
  'Exposed enemies take more from every wound. Chains and ice open them up.',
  'Now and then a blow lands with full force. A barrier makes it heavier.',
  'A stagger bar that breaks buys you seconds. Spend them.',
  'The smith can change one affix on an item, again and again.',
  'Break a legendary item and its power stays with the smith. Set it into another.',
  'Helm, armour and one jewel can tell a story together. From rare upwards, whole, they change a skill.',
  'Hold Alt to read every name on the ground.',
  'Points are free to take back. Try another path.',
  'What the bells call up, the bells can lay down.',
];

export function LoadingScreen({ progress }: { progress: number }): ReactNode {
  const [hint, setHint] = useState(() => Math.floor(Math.random() * HINTS.length));
  useEffect(() => {
    const id = setInterval(() => setHint((h) => (h + 1) % HINTS.length), 6000);
    return () => clearInterval(id);
  }, []);
  const labels = useKeyName()('labels');
  const { namesStay } = useGame().profile.settings;
  return (
    <div className="screen loading">
      <Backdrop />
      <Logo />
      <div className="load" role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><i style={{ transform: `scaleX(${progress})` }} /></div>
      <p className="hint" aria-live="off">{HINTS[hint]!.replace('Hold Alt', `${namesStay ? 'Press' : 'Hold'} ${labels || 'Alt'}`)}</p>
    </div>
  );
}

/** The gate itself: portcullis, moon, fog and grave candles. Stands behind the title before a level is there. */
const CANDLES = [[118, 812, 40], [150, 826, 26], [186, 818, 34], [262, 840, 20], [1338, 836, 22], [1404, 816, 38], [1440, 828, 24], [1478, 808, 44]] as const;
const Backdrop = (): ReactNode => (
  <svg className="backdrop" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id="bd-sky" cx=".5" cy=".34" r=".6"><stop offset="0" stopColor="#4a6266" /><stop offset=".34" stopColor="#233337" /><stop offset="1" stopColor="#05080a" /></radialGradient>
      <linearGradient id="bd-fog" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5b7376" stopOpacity="0" /><stop offset=".55" stopColor="#4e6669" stopOpacity=".3" /><stop offset="1" stopColor="#06090a" /></linearGradient>
      <linearGradient id="bd-wall" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#0c1112" /><stop offset=".225" stopColor="#223034" /><stop offset=".262" stopColor="#4a6368" /><stop offset=".5" stopColor="#1f2b2e" /><stop offset=".738" stopColor="#4a6368" /><stop offset=".775" stopColor="#223034" /><stop offset="1" stopColor="#0c1112" /></linearGradient>
      <linearGradient id="bd-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1c2d32" /><stop offset=".6" stopColor="#0a1113" /><stop offset="1" stopColor="#040607" /></linearGradient>
      <radialGradient id="bd-glow"><stop offset="0" stopColor="#ffb562" stopOpacity=".5" /><stop offset=".35" stopColor="#d8691f" stopOpacity=".16" /><stop offset="1" stopColor="#a03c10" stopOpacity="0" /></radialGradient>
      <filter id="bd-soft"><feGaussianBlur stdDeviation="5" /></filter>
      <filter id="bd-mist" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".0035 .012" numOctaves="4" seed="9" /><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .62  0 0 0 0 .64  .9 0 0 0 -.33" /></filter>
      <filter id="bd-stone" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".012 .03" numOctaves="5" seed="3" result="n" /><feDiffuseLighting in="n" surfaceScale="5" diffuseConstant="1.05" lightingColor="#8fa5a6" result="l"><feDistantLight azimuth="250" elevation="38" /></feDiffuseLighting><feComposite in="l" in2="SourceGraphic" operator="in" result="s" /><feBlend in="s" in2="SourceGraphic" mode="multiply" /></filter>
    </defs>
    <rect width="1600" height="900" fill="url(#bd-sky)" />
    <circle cx="800" cy="300" r="118" fill="#a9c0bf" opacity=".2" filter="url(#bd-soft)" /><circle cx="800" cy="300" r="92" fill="#cfdcd6" opacity=".34" />
    <g fill="#141d20" filter="url(#bd-soft)"><path d="M380 900V520l24-70 24 70V470l40-120 40 120v430zM1080 900V480l36-130 36 130v50l26-80 26 80v370zM660 900V600l20-60 20 60v300zM900 900V570l22-70 22 70v330z" /></g>
    <rect width="1600" height="900" filter="url(#bd-mist)" opacity=".5" />
    <rect y="420" width="1600" height="480" fill="url(#bd-fog)" />
    <g fill="#050708">
      {Array.from({ length: 13 }, (_, i) => { const x = 452 + i * 58; return <path key={i} d={`M${x - 5} 0h10V${192 + Math.abs(i - 6) * 40}l-5 26-5-26z`} />; })}
      <path d="M420 196h760v9H420zM420 128h760v7H420z" />
    </g>
    <path fillRule="evenodd" fill="url(#bd-wall)" filter="url(#bd-stone)" d="M0 0H1600V900H1180V520C1180 330 1010 190 800 70 590 190 420 330 420 520V900H0Z" />
    <g fill="none" stroke="#000" strokeOpacity=".7" strokeWidth="7"><path d="M398 900V514C398 318 574 172 800 44 1026 172 1202 318 1202 514V900M370 900V506C370 296 556 144 800 12 1044 144 1230 296 1230 506V900" /></g>
    <g fill="none" stroke="#4d6063" strokeOpacity=".55" strokeWidth="1.5"><path d="M419 900V520C419 330 590 190 800 70M402 900V514C402 320 576 174 800 48M374 900V506C374 298 558 148 800 16M1181 900V520C1181 330 1010 190 800 70M1198 900V514C1198 320 1024 174 800 48M1226 900V506C1226 298 1042 148 800 16" /></g>
    {[92, 214, 1296, 1418].map((x) => (
      <g key={x}><path d={`M${x} 900V330Q${x} 262 ${x + 45} 216 ${x + 90} 262 ${x + 90} 330V900Z`} fill="url(#bd-glass)" stroke="#2c393c" strokeWidth="2" /><path d={`M${x + 45} 222V900M${x} 420H${x + 90}M${x} 560H${x + 90}M${x} 700H${x + 90}`} stroke="#10181a" strokeWidth="4" /></g>
    ))}
    <path d="M0 900V806l70-6 60 14 90-8 80 16 90-4 60 22 350 6 350-6 60-22 90 4 80-16 90 8 60-14 70 6v94z" fill="#030405" />
    {CANDLES.map(([x, y, h]) => (
      <g key={x}><circle cx={x} cy={y - h - 14} r="84" fill="url(#bd-glow)" /><path d={`M${x - 7} ${y + 14}V${y - h}h14v${h + 14}z`} fill="#6d5940" /><path d={`M${x} ${y - h - 24}c5 9 7 13 5 18-2 5-8 5-10 0-2-5 1-9 5-18z`} fill="#ffd89a" /></g>
    ))}
  </svg>
);

const SKILL_SLOTS = [0, 1, 2, 3, 4, 5];
export function TitleScreen(): ReactNode {
  const game = useGame();
  const p = game.profile;
  const veteran = p.level > 1 || p.xp > 0;
  const [forgets] = useState(() => !keepsSaves());
  return (
    <div className={cx('screen title', game.world && 'over-world')} role="dialog" aria-label="Mourngate">
      {!game.world && <Backdrop />}
      <Logo tagline="The bells are not for the dead" />
      <div className="oaths" role="radiogroup" aria-label="Choose your class">
        {CLASSES.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={c.id === p.classId} className="oath" onClick={() => { if (c.id === p.classId) return; game.playUi(CUE.select); game.selectClass(c.id); }}>
            <Effigy classId={c.id} />
            <span className="oath-text">
              <b>{c.name}</b><i>{c.weapon}</i><Rule /><span>{c.line}</span>
              <span className="oath-skills">{SKILL_SLOTS.map((slot) => { const k = skillOf(c.id, slot); return k && <img key={slot} src={getIcon(k.id)} alt={k.name} title={k.name} />; })}</span>
            </span>
          </button>
        ))}
      </div>
      <nav className="title-nav" aria-label="Main menu">
        <Btn kind="blood" className="btn-big" data-autofocus onClick={() => void game.startRun({ kind: 'campaign', tier: Math.min(p.tier, p.tierUnlocked) })}>{veteran ? 'Return to Mourngate' : 'Enter Mourngate'}</Btn>
        <p>{veteran ? <>Level {p.level}, {TIERS[Math.min(p.tier, p.tierUnlocked)]!.name}</> : 'Both heroes share one reliquary and one road.'}</p>
        {forgets && <p>This browser saves nothing for this page. Your hero lives until you close it.</p>}
        {game.mark && <p className="mark"><Glyph name="aim" />{markNews(game.mark, localDay())}</p>}
        <div><Btn glyph="gear" onClick={() => game.openPanel('settings')}>Settings</Btn><Btn glyph="book" onClick={() => game.openPanel('help')}>Controls</Btn></div>
      </nav>
    </div>
  );
}

export function PauseMenu({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const yard = game.world?.yard;
  const away = game.run !== null && game.run.kind !== 'campaign';
  const [telling, setTelling] = useState(false);
  return (
    <div className="veil">
      <section className="dialog menu" role="dialog" aria-modal="true" aria-labelledby="pause-title">
        <Rail className="dialog-rail" />
        <Strip id="pause-title">Paused</Strip>
        <nav>
          <Btn kind="blood" data-autofocus onClick={onClose}>Continue</Btn>
          <Btn onClick={() => game.openPanel('settings')}>Settings</Btn>
          <Btn onClick={() => game.openPanel('help')}>Controls</Btn>
          {game.profile.strength !== FULL && <Btn onClick={() => { game.takeStrength(); onClose(); }}>Take all skills at once</Btn>}
          {yard?.open === 1 && <Btn onClick={() => { game.beginTrial(!yard.wanted); onClose(); }}>{companyWords(yard.wanted)}</Btn>}
          {OWN_SERVER && <Btn onClick={() => setTelling(true)}>Tell the ringer</Btn>}
          {away && <Btn onClick={() => game.leaveRun()}>Return to Mourngate</Btn>}
          <Btn onClick={() => game.openPanel('title')}>Leave to title</Btn>
        </nav>
      </section>
      {telling && <WordPage onClose={() => setTelling(false)} />}
    </div>
  );
}

export function DeathScreen(): ReactNode {
  const game = useGame();
  const [telling, setTelling] = useState(false);
  const away = game.run !== null && game.run.kind !== 'campaign';
  return (
    <>
      <div className="screen death" role="alertdialog" aria-labelledby="death-title" aria-describedby="death-text">
        <h2 id="death-title">You have fallen</h2>
        <Rule />
        <p id="death-text">The gate remembers you. Nothing you carry is lost. Your body stays where you fell: go back to it, and its ash lends you strength.</p>
        <div className="actions"><Btn kind="blood" className="btn-big" data-autofocus onClick={() => game.respawn()}>Rise again</Btn>{away && <Btn className="btn-big" onClick={() => game.leaveRun()}>Return to Mourngate</Btn>}<Btn className="btn-big" onClick={() => setTelling(true)}>Tell the ringer</Btn></div>
      </div>
      {telling && <WordPage onClose={() => setTelling(false)} />}
    </>
  );
}
