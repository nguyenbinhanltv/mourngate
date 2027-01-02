import type { ReactNode } from 'react';
import type { MouseButton } from '../../core/keys';

/** Flat one-colour glyphs on a 24 x 24 grid, painted in currentColor. Holes rely on evenodd. */
const GLYPHS = {
  helm: 'M6 3h12l2 4v8l-4 6h-3v-7h-2v7H8l-4-6V7zm.5 5v3h4V8zm7 0v3h4V8z',
  tree: 'M11 22v-6l-5-3V9L3 7l1-1 3 1V4h2v4l2 1V2h2v7l2-1V4h2v3l3-1 1 1-3 2v4l-5 3v6z',
  paragon: 'M12 1l11 11-11 11L1 12zm0 4.2L5.2 12 12 18.8 18.8 12zM12 8l4 4-4 4-4-4z',
  gear: 'M10 1h4l.6 3 2.3 1 2.5-1.7 2.8 2.8L20.5 8.6l1 2.3 2.5.6v3l-2.5.6-1 2.3 1.7 2.5-2.8 2.8-2.5-1.7-2.3 1L14 24h-4l-.6-2.6-2.3-1-2.5 1.7-2.8-2.8 1.7-2.5-1-2.3L0 14v-3l2.5-.6 1-2.3L1.8 5.6l2.8-2.8L7.1 4.5l2.3-1zm2 7a4 4 0 100 8 4 4 0 000-8z',
  book: 'M3 3l8 2v16l-8-2zm18 0l-8 2v16l8-2zM5 7v1.5l4 1V8zm0 4v1.5l4 1V12zm14-4v1.5l-4 1V8zm0 4v1.5l-4 1V12z',
  close: 'M4 6l2-2 6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6z',
  sort: 'M7 3l5 6H9v12H5V9H2zm10 18l-5-6h3V3h4v12h3z',
  sword: 'M20 2l2 2-1 5-9 9-3-3 9-9zM8 13l5 5-2 1-1.5-1L5 22.5 1.5 19 6 14.5 5 13z',
  swords: 'M2 2l5 1 6 7-2 2-7-6zm20 0l-5 1L6.5 15.5 5 14l-1.5 1.5 2 2L2 21l1 1 3.5-3.5 2 2L10 19l-1.5-1.5L21 7zM15 13l-2 2 3 3-1.5 1.5L16 21l2-2 3 3 1-1-3-3 2-2-1.5-1.5L18 16z',
  shield: 'M12 1l9 3v7c0 6-4 10-9 12-5-2-9-6-9-12V4zm-1.2 5v4H7v2.4h3.8V18h2.4v-5.6H17V10h-3.8V6z',
  lock: 'M6 10V7a6 6 0 0112 0v3h2v12H4V10zm3 0h6V7a3 3 0 00-6 0zm3 3a2 2 0 00-1 3.7V19h2v-2.3A2 2 0 0012 13z',
  unlock: 'M6 10V6a5.5 5.5 0 0110.9-1l-2.8.8A2.6 2.6 0 009 6v4h11v12H4V10zm6 3a2 2 0 00-1 3.7V19h2v-2.3A2 2 0 0012 13z',
  star: 'M12 0l2.2 6.7L20.5 3.5l-3.2 6.3L24 12l-6.7 2.2 3.2 6.3-6.3-3.2L12 24l-2.2-6.7-6.3 3.2 3.2-6.3L0 12l6.7-2.2L3.5 3.5l6.3 3.2z',
  drop: 'M10 2h4v9h5l-7 7-7-7h5zM3 20h18v2H3z',
  hammer: 'M3 5l5-4h9l4 3v5h-6V7h-1v15h-4V7H8l-2 3H3z',
  anvil: 'M1 6h6V4h16v3c-4 0-6 2-7 5l3 5v3H6v-3l3-4C6 13 2 11 1 6z',
  chest: 'M4 4h16l2 6v11H2V10zm1.4 2L4 10h16l-1.4-4zM10 11v5h4v-5zm1.2 1.5h1.6v2h-1.6z',
  gate: 'M12 1c5 3 8 7 8 12v10h-3V13c0-4-2-6.5-5-9-3 2.5-5 5-5 9v10H4V13C4 8 7 4 12 1zM8.5 12h1.6v11H8.5zm2.7-3h1.6v14h-1.6zm2.7 3h1.6v11h-1.6zM8 15h8v1.5H8z',
  bell: 'M11 1h2v2c4 .8 5.5 4 5.5 8 0 3 1 5 3 6.5V19h-19v-1.5c2-1.5 3-3.5 3-6.5 0-4 1.5-7.2 5.5-8zM9.5 20h5a2.5 2.5 0 01-5 0z',
  waves: 'M2 22V9l3-3 3 3v13zm7 0V5l3-4 3 4v17zm7 0V9l3-3 3 3v13zM4 11v3h2v-3zm7-3v4h2V8zm7 3v3h2v-3z',
  skull: 'M12 1c6 0 10 4 10 9 0 3-1 5-3 6.5V20h-3v3h-2v-3h-1v3h-2v-3h-1v3H8v-3H5v-3.5C3 15 2 13 2 10c0-5 4-9 10-9zM8 9a2.5 2.5 0 100 5 2.5 2.5 0 000-5zm8 0a2.5 2.5 0 100 5 2.5 2.5 0 000-5zm-4 5l-1.5 3h3z',
  hourglass: 'M5 1h14v3l-1 1c0 4-2 5.5-4.5 7 2.5 1.5 4.5 3 4.5 7l1 1v3H5v-3l1-1c0-4 2-5.5 4.5-7C8 10.5 6 9 6 5L5 4zm3.5 5c.5 2 1.8 3 3.5 4 1.7-1 3-2 3.5-4z',
  up: 'M12 3l9 9h-5v9H8v-9H3z',
  refund: 'M12 4V0L5 6l7 6V8a5.5 5.5 0 11-5.5 5.5H2.5A9.5 9.5 0 1012 4z',
  plus: 'M10 2h4v8h8v4h-8v8h-4v-8H2v-4h8z',
  minus: 'M2 10h20v4H2z',
  aim: 'M11 0h2v4a8 8 0 017 7h4v2h-4a8 8 0 01-7 7v4h-2v-4a8 8 0 01-7-7H0v-2h4a8 8 0 017-7zm1 6a6 6 0 100 12 6 6 0 000-12zm0 4a2 2 0 110 4 2 2 0 010-4z',
  door: 'M3 22V9c0-5 4-8 9-8s9 3 9 8v13zm3-2h5V4.5C8 5 6 6.5 6 9zm7 0h5V9c0-2.5-2-4-5-4.5zm-4-8h1.5v3H9zm4.5 0H15v3h-1.5z',
  check: 'M2 13l3-3 5 5L20 4l2 3-12 14z',
  pad: 'M7 5h10c4 0 6 3 6.5 8 .5 4-1 6.5-3 6.5S17 16 15.5 16h-7C7 16 5.5 19.5 3.5 19.5S0 17 .5 13C1 8 3 5 7 5zm-.5 3v1.7H4.8v1.6h1.7V13h1.7v-1.7h1.7V9.7H8.2V8zM16 8.5a1.2 1.2 0 100 2.4 1.2 1.2 0 000-2.4zm2.5 2.6a1.2 1.2 0 100 2.4 1.2 1.2 0 000-2.4z',
  heart: 'M12 22C5 16 1 12 1 7.5 1 4 3.5 2 6.5 2 9 2 11 3.5 12 5.5 13 3.5 15 2 17.5 2 20.5 2 23 4 23 7.5 23 12 19 16 12 22zM6.5 5C4.8 5 4 6.5 4 8h1.8c0-1 .4-1.5 1.2-1.7z',
  boot: 'M6 1h8v11l7 4c2 1 2 3 2 5H4v-3l2-4zm-2 21h18v1.5H4zM8 4v1.5h4V4zm0 3.5V9h4V7.5z',
  flame: 'M13 0c1 5 7 8 7 14.5C20 20 16.5 24 12 24s-8-4-8-9c0-4 2-6 3-9 1 2 1.5 3 3 4 1-3.5 2-6 3-10zm-1 21.5c2 0 3.5-1.5 3.5-3.7 0-2.3-2-3.3-2.8-5.8-1 2.5-4.2 3.5-4.2 6 0 2 1.5 3.5 3.5 3.5z',
  flake: 'M11 0h2v3.5L15.5 1 17 2.5l-4 4v3.8L16.3 8.4 17.7 3l2 .5-.9 3.4 3-1.7 1 1.7-3 1.8 3.4.9-.5 2-5.5-1.5L14 12l3.2 1.9 5.5-1.5.5 2-3.4.9 3 1.8-1 1.7-3-1.7.9 3.4-2 .5-1.4-5.4-3.3-1.9v3.8l4 4-1.5 1.5-2.5-2.5V24h-2v-3.5L8.5 23 7 21.5l4-4v-3.8l-3.3 1.9L6.3 21l-2-.5.9-3.4-3 1.7-1-1.7 3-1.8-3.4-.9.5-2 5.5 1.5L10 12l-3.2-1.9-5.5 1.5-.5-2 3.4-.9-3-1.8 1-1.7 3 1.7-.9-3.4 2-.5 1.4 5.4 3.3 1.9V6.5l-4-4L8.5 1 11 3.5z',
  eye: 'M12 4c5.5 0 9 4 11.5 8-2.5 4-6 8-11.5 8S3 16 .5 12C3 8 6.5 4 12 4zm0 3a5 5 0 100 10 5 5 0 000-10zm0 2.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z',
  blood: 'M12 0c3 6 7.5 9.5 7.5 15.5 0 5-3.5 8.5-7.5 8.5s-7.5-3.5-7.5-8.5C4.5 9.5 9 6 12 0zM8 14c-1 3 0 6 3 7-1.5-2-2.2-4-3-7z',
  moon: 'M14 1a11 11 0 108 17A10 10 0 0114 1zm4.5 4l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z',
  bones: 'M4 2a3 3 0 013 2l1 3 8 8 3 1a3 3 0 11-3 4l-1-3-8-8-3-1a3 3 0 010-6zm16 0a3 3 0 010 6l-3 1-2 2-2-2 2-2 1-3a3 3 0 014-2zM4 22a3 3 0 010-6l3-1 2-2 2 2-2 2-1 3a3 3 0 01-4 2z',
} as const;
export type GlyphName = keyof typeof GLYPHS;

export function Glyph({ name, className }: { name: GlyphName; className?: string }): ReactNode {
  return (
    <svg className={className ? `gl ${className}` : 'gl'} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fillRule="evenodd" d={GLYPHS[name]} />
    </svg>
  );
}

/** Mouse with the pressed button lit, for control hints. Those under the thumb cannot be seen from above: they have a number. */
export function MouseGlyph({ button }: { button: MouseButton | 'drag' }): ReactNode {
  const thumb = button === 'back' ? '4' : button === 'forward' ? '5' : '';
  return (
    <svg className="mouse" viewBox="0 0 20 24" aria-hidden="true" focusable="false">
      <path d="M10 1c5 0 8 3 8 8v6c0 5-3 8-8 8s-8-3-8-8V9c0-5 3-8 8-8z" fill={thumb ? '#e6b93c' : '#8d8b84'} stroke="#14181a" strokeWidth="1.2" />
      {button === 'left' && <path d="M9.4 2C5 2.2 3 4.8 3 9v2h6.4z" fill="#e6b93c" />}
      {button === 'right' && <path d="M10.6 2C15 2.2 17 4.8 17 9v2h-6.4z" fill="#e6b93c" />}
      {thumb ? <text x="10" y="17.6" textAnchor="middle" fontSize="16" fontWeight="700" fill="#1b1814">{thumb}</text> : <path d="M10 1v10M2 11.5h16" stroke="#14181a" strokeWidth="1.2" />}
      {button === 'middle' && <rect x="8" y="4" width="4" height="7" rx="2" fill="#e6b93c" stroke="#14181a" />}
      {button === 'drag' && <path d="M4 17h12M6.5 14.5L4 17l2.5 2.5m7-5L16 17l-2.5 2.5" stroke="#e6b93c" strokeWidth="1.6" fill="none" />}
    </svg>
  );
}

export function Coin(): ReactNode {
  return (
    <svg className="coin" viewBox="0 0 28 24" aria-hidden="true" focusable="false">
      <ellipse cx="17" cy="15" rx="9.5" ry="7.5" fill="#6b4a18" /><ellipse cx="17" cy="13.5" rx="9.5" ry="7.5" fill="#c08f3a" />
      <ellipse cx="17" cy="13.5" rx="6.8" ry="5.2" fill="none" stroke="#7a5820" strokeWidth="1.2" />
      <ellipse cx="10.5" cy="10.5" rx="9" ry="7.5" fill="#6b4a18" /><ellipse cx="10.5" cy="9" rx="9" ry="7.5" fill="#deb463" />
      <path d="M10.5 4.5c2 1.2 2.6 3 2.6 6h-5.2c0-3 .6-4.8 2.6-6zM7 11h7v1.2H7z" fill="#8a6526" />
      <path d="M3 7.5C4.5 3.8 8 2.3 11.5 2.5" stroke="#fbe6ad" strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </svg>
  );
}
export function AshPile(): ReactNode {
  return (
    <svg className="coin" viewBox="0 0 28 24" aria-hidden="true" focusable="false">
      <path d="M2 20c3-7 6-6 8-11 1 2 3 1 4-4 2 5 4 3 5 7 3 1 5 4 7 8-6 3-18 3-24 0z" fill="#5d5f63" />
      <path d="M5 19c3-4 5-4 6-7 2 2 3 1 4-3 1 4 3 3 4 6 2 1 3 2 4 4-5 2-13 2-18 0z" fill="#8f9195" />
      <path d="M12 17l2-3 2 3-2 2zM8 18l1.2-1.8L10.4 18l-1.2 1.2zM18 18.2l1.2-1.8 1.2 1.8-1.2 1.2z" fill="#ff8a4a" />
    </svg>
  );
}
export function SigilMark(): ReactNode {
  return (
    <svg className="coin" viewBox="0 0 28 24" aria-hidden="true" focusable="false">
      <path d="M14 1l10 6v10l-10 6-10-6V7z" fill="#2a3a52" stroke="#86a4c6" strokeWidth="1.4" />
      <path d="M14 4.5c3.5 2 5 4.7 5 8.5v3h-2v-3c0-2.5-1-4.2-3-5.8-2 1.6-3 3.3-3 5.8v3H9v-3c0-3.8 1.5-6.5 5-8.5zM13 11h2v8h-2z" fill="#a9c6e4" />
    </svg>
  );
}

/** Material for the smith, as a sum. */
export const Payment = ({ ash, sigils }: { ash: number; sigils: number }): ReactNode => (
  <><b><AshPile /><span className="sr">Ash </span>{ash}</b>{sigils > 0 && <b><SigilMark /><span className="sr">Sigils </span>{sigils}</b>}</>
);

/*
 * MOURNGATE. The letters are built from flared stems and nail points on a 100-unit cap height; the A is the gate itself
 * with its portcullis half down. No font is involved.
 */
const stem = (x: number, y0: number, y1: number, w: number, f = 6): string => {
  const h = y1 - y0;
  const a = y0 + h * 0.24;
  const b = y1 - h * 0.24;
  return `M${x - w - f} ${y0}L${x + w + f} ${y0}Q${x + w} ${y0 + 5} ${x + w} ${a}L${x + w} ${b}Q${x + w} ${y1 - 5} ${x + w + f} ${y1}L${x - w - f} ${y1}Q${x - w} ${y1 - 5} ${x - w} ${b}L${x - w} ${a}Q${x - w} ${y0 + 5} ${x - w - f} ${y0}Z`;
};
const LETTERS: readonly (readonly [advance: number, path: string])[] = [
  [112, `${stem(14, 0, 100, 6)}${stem(94, 0, 100, 8)}M6 0H27L56 60 84 0H98L57 96 54 112 50 96Z`],
  [98, 'M46-3C73-3 90 19 90 50S73 103 46 103 2 81 2 50 19-3 46-3ZM42 6C27 8 20 27 22 52S36 96 51 94 72 73 70 48 57 4 42 6ZM46-20L51-11 46-3 41-11ZM46 103L51 111 46 121 41 111Z'],
  [96, `${stem(16, 0, 56, 8)}${stem(76, 0, 56, 4.5)}M8 40V66C8 91 25 103 46 103S80.5 90 80.5 66V40H71.5V67C71.5 84 63 93 49 93S24 84 24 66V40Z`],
  [96, `${stem(16, 0, 100, 8)}M12 0H46C70 0 80 11 80 27S68 54 46 54H22V46H42C55 46 61 39 61 27S54 8 42 8H12ZM36 51L55 49C62 74 76 95 102 106 76 111 60 97 51 80 45 68 41 59 36 51Z`],
  [104, `${stem(16, 0, 100, 4.5)}${stem(84, 0, 92, 4.5)}M2 0H28L88 82V110L82 106 14 12Z`],
  [100, `M84 28L76 5C67-1 57-3 46-3 19-3 2 19 2 50S19 103 47 103C62 103 74 99 84 90V82C75 91 66 94 57 92 35 89 23 72 23 48S35 6 51 6C65 6 76 14 84 28Z${stem(79, 52, 98, 6.5, 7)}`],
  [102, `M-3 100C6 98 9 92 10 82 13 45 24 14 48-13 72 14 83 45 86 82 87 92 90 98 99 100H61C69 98 70 92 69 82 67 55 60 34 48 18 36 34 29 55 27 82 26 92 27 98 35 100ZM48-30L53-20 48-12 43-20ZM29 55H67V61H29ZM35 44H40V78L37.5 88 35 78ZM45.5 34H50.5V84L48 95 45.5 84ZM56 44H61V78L58.5 88 56 78Z`],
  [94, 'M2 0H86L91 28C85 14 76 9 63 9H26C13 9 4 14-2 28ZM34 5H54L52.5 84 44.5 122 36 84Z'],
  [80, `${stem(16, 0, 100, 8)}M12 0H66L71 25C65 13 56 9 44 9H12ZM12 100H71L78 72C69 87 59 91 44 91H12ZM20 46H44C51 46 53 42 55 35L60 50 55 65C53 58 51 54 44 54H20Z`],
];
const LOGO_W = LETTERS.reduce((w, [a]) => w + a, 0);
const PLACED = LETTERS.map(([, path], i) => [LETTERS.slice(0, i).reduce((w, [a]) => w + a, 0), path] as const);

export function Logo({ tagline }: { tagline?: string }): ReactNode {
  return (
    <svg className="logo" viewBox={`-30 -46 ${LOGO_W + 52} ${tagline ? 232 : 186}`} role="img" aria-label="Mourngate">
      <defs>
        <linearGradient id="lg-pewter" x1="0" y1="-20" x2="0" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f2ece0" /><stop offset=".38" stopColor="#b9b4a8" /><stop offset=".52" stopColor="#6f6d68" /><stop offset=".62" stopColor="#a49d90" /><stop offset="1" stopColor="#4a4643" />
        </linearGradient>
        <radialGradient id="lg-ember" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#a5150f" stopOpacity=".55" /><stop offset=".6" stopColor="#5a0b08" stopOpacity=".22" /><stop offset="1" stopColor="#300" stopOpacity="0" />
        </radialGradient>
        <filter id="lg-cast" x="-5%" y="-20%" width="110%" height="140%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="3" seed="5" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="3.2" xChannelSelector="R" yChannelSelector="G" result="g" />
          <feGaussianBlur in="g" stdDeviation="1.5" result="b" />
          <feSpecularLighting in="b" surfaceScale="4" specularConstant=".9" specularExponent="16" lightingColor="#fff1d8" result="s"><feDistantLight azimuth="235" elevation="38" /></feSpecularLighting>
          <feComposite in="s" in2="g" operator="in" result="s2" />
          <feTurbulence type="fractalNoise" baseFrequency=".03 .05" numOctaves="5" seed="9" result="m" />
          <feColorMatrix in="m" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.9 0 0 0 -.75" result="grime" />
          <feComposite in="grime" in2="g" operator="in" result="grime2" />
          <feMerge><feMergeNode in="g" /><feMergeNode in="grime2" /><feMergeNode in="s2" /></feMerge>
        </filter>
      </defs>
      <ellipse cx={LOGO_W / 2} cy="56" rx={LOGO_W * 0.56} ry="100" fill="url(#lg-ember)" />
      <g stroke="#050404" strokeWidth="9" strokeLinejoin="round" fill="#050404" opacity=".9">
        {PLACED.map(([x, d], i) => <path key={i} d={d} transform={`translate(${x} 2)`} />)}
      </g>
      <g fill="url(#lg-pewter)" fillRule="evenodd" filter="url(#lg-cast)">
        {PLACED.map(([x, d], i) => <path key={i} d={d} transform={`translate(${x} 0)`} />)}
      </g>
      {tagline && (
        <g>
          <path d={`M${LOGO_W * 0.02} 160H${LOGO_W * 0.18}M${LOGO_W * 0.82} 160H${LOGO_W * 0.98}`} stroke="#7d6a58" strokeWidth="1.5" />
          <text x={LOGO_W / 2} y="167" textAnchor="middle" className="logo-tag">{tagline}</text>
        </g>
      )}
    </svg>
  );
}

/** Wrought bar with coffin nails and a small bell boss. Sits on the top edge of dialogs and screens. */
export function Rail({ className }: { className?: string }): ReactNode {
  const nail = (x: number, h: number): string => `M${x - 3} 20h6l-1.5 5L${x} ${25 + h}l-1.5-${h}z`;
  const half = (
    <g>
      <path d="M200 17H28L8 20l20 3h172z" fill="url(#rl-iron)" stroke="#000" strokeWidth="1" />
      <path d="M198 18H30" stroke="#5a686b" strokeWidth=".9" />
      <path d={[60, 92, 124].map((x, i) => nail(x, 6 + i * 4)).join('')} fill="#1b2223" stroke="#000" strokeWidth=".8" />
      <path d="M150 17c4-9 14-12 24-9 4 1 8 5 12 9M160 17c3-5 8-7 14-5M150 23c5 8 16 10 26 6M36 17c3-5 9-7 14-4 2 1 3 3 4 4" fill="none" stroke="#2b3537" strokeWidth="2.4" />
      <path d="M150 17c4-9 14-12 24-9" fill="none" stroke="#5a686b" strokeWidth=".7" />
      <path d="M57 14h6v3h-6zM89 14h6v3h-6zM121 14h6v3h-6z" fill="#3b484b" />
    </g>
  );
  return (
    <svg className={className ? `rail ${className}` : 'rail'} viewBox="0 0 400 52" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="rl-iron" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#46555a" /><stop offset=".4" stopColor="#1d2527" /><stop offset="1" stopColor="#0a0d0e" /></linearGradient>
        <linearGradient id="rl-bell" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#2a2f30" /><stop offset=".35" stopColor="#8d8a7e" /><stop offset=".6" stopColor="#4c4b45" /><stop offset="1" stopColor="#16191a" /></linearGradient>
      </defs>
      {half}
      <g transform="matrix(-1 0 0 1 400 0)">{half}</g>
      <path d="M196 5h8v5c8 2 11 8 11 16 0 5 2 8 6 11v4h-42v-4c4-3 6-6 6-11 0-8 3-14 11-16z" fill="url(#rl-bell)" stroke="#000" strokeWidth="1.4" />
      <path d="M183 34h34M187 29h26" stroke="#1a1d1d" strokeWidth="1.1" /><path d="M195 41h10l-2 7-3 3-3-3z" fill="#5c5a52" stroke="#000" />
      <path d="M201 11l-3 8 4 5-3 7" fill="none" stroke="#0a0b0b" strokeWidth="1.5" />
    </svg>
  );
}

/** Engraved divider: hairline with a diamond nail. */
export function Rule({ end }: { end?: boolean }): ReactNode {
  return <div className={end ? 'rule rule-end' : 'rule'} aria-hidden="true"><i /></div>;
}
