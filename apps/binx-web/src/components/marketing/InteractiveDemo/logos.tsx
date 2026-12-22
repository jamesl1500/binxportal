/**
 * logos.tsx - the three made-up logo directions in the /demo walkthrough,
 * drawn inline so the demo loads no images.
 *
 * @module apps/binx-web/src/components/marketing/InteractiveDemo/logos.tsx
 */
const Sprig = () => (
  <svg viewBox="0 0 240 150" role="img" aria-label="A fennel sprig above the word fennel in small letters">
    <g fill="none" stroke="#2f5d43" strokeWidth="3" strokeLinecap="round">
      <path d="M120 92V44M120 74C108 70 100 60 98 46M120 74c12-4 20-14 22-28M120 60c-6-4-10-12-10-22M120 60c6-4 10-12 10-22" />
    </g>
    <g fill="#d9a441">
      <circle cx="98" cy="42" r="5" />
      <circle cx="142" cy="42" r="5" />
      <circle cx="110" cy="33" r="5" />
      <circle cx="130" cy="33" r="5" />
      <circle cx="120" cy="39" r="5" />
    </g>
    <text x="120" y="126" textAnchor="middle" fontFamily="Georgia, serif" fontSize="30" fill="#2f5d43">
      fennel
    </text>
  </svg>
);

const Stamp = () => (
  <svg viewBox="0 0 240 150" role="img" aria-label="A round stamp with a large letter F and the words baked daily">
    <circle cx="120" cy="75" r="58" fill="#c8553d" />
    <circle cx="120" cy="75" r="50" fill="none" stroke="#fff4e6" strokeWidth="2" strokeDasharray="2 5" />
    <text x="120" y="90" textAnchor="middle" fontFamily="Georgia, serif" fontSize="58" fontWeight="700" fill="#fff4e6">
      F
    </text>
    <text x="120" y="110" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="8" letterSpacing="2" fill="#fff4e6">
      BAKED DAILY
    </text>
  </svg>
);

const Block = () => (
  <svg viewBox="0 0 240 150" role="img" aria-label="The word Fennel in heavy letters over a rising loaf shape">
    <path d="M52 74a68 48 0 0 1 136 0z" fill="#f2b84b" />
    <path d="M92 48l8 14M120 40v16M148 48l-8 14" stroke="#1f2a44" strokeWidth="4" strokeLinecap="round" />
    <text
      x="120"
      y="112"
      textAnchor="middle"
      fontFamily="Arial Black, Arial, sans-serif"
      fontSize="34"
      fontWeight="900"
      fill="#1f2a44"
    >
      FENNEL
    </text>
  </svg>
);

export const LOGOS = [
  { id: "sprig", name: "Direction A, Sprig", background: "#f3f6ef", Art: Sprig },
  { id: "stamp", name: "Direction B, Stamp", background: "#fff4e6", Art: Stamp },
  { id: "block", name: "Direction C, Loaf", background: "#eef1f8", Art: Block },
];
