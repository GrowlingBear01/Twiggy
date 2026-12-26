// Transparent vector SVG faithfully recreating Twiggu Concept B (momo/dumpling genie-bot in terracotta bowl).
// Zero background rectangle — scales razor-sharp at any size across both Day & Espresso Night Mode.
export default function TwigguMascot({ size = 56, className = "" }) {
  return (
    <svg
      viewBox="0 0 120 128"
      width={size}
      height={size}
      fill="none"
      className={`twiggu-svg ${className}`}
      aria-hidden="true"
    >
      {/* Curling steam wisps */}
      <path
        d="M55 32c-4-7 2-12-2-17-2-2-5-2-6 1-1 3 3 4 4 1"
        stroke="var(--ink)"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.88"
      />
      <path
        d="M65 30c5-8 1-16 8-20 4-2 8 1 7 5-1 3-4 4-6 2"
        stroke="var(--ink)"
        strokeWidth="4.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.92"
      />

      {/* Dumpling / momo body */}
      <path
        d="M21 82c0-20 11-31 23-37 5-3 7-10 12-10 2 0 4 2 5 2s3-2 5-2c5 0 7 7 12 10 12 6 21 17 21 37 0 6-3 10-8 12H29c-5-2-8-6-8-12Z"
        fill="#f7efe4"
        stroke="#1c1410"
        strokeWidth="1.2"
        strokeOpacity="0.14"
      />
      {/* Top pleat creases */}
      <path d="M53 41c-1 5-3 8-5 11M60 40v11M67 41c1 5 3 8 5 11" stroke="#ebd3bc" strokeWidth="3.2" strokeLinecap="round" />

      {/* Visor */}
      <rect x="33" y="61" width="54" height="25" rx="12.5" fill="#18120e" />

      {/* Happy crescent eyes */}
      <path d="M43 74.5c2-4.8 8-4.8 10 0" stroke="#f7f0e6" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M67 74.5c2-4.8 8-4.8 10 0" stroke="#f7f0e6" strokeWidth="3.4" strokeLinecap="round" />

      {/* Cute smile */}
      <path d="M55.5 79.5c2.2 2.7 6.8 2.7 9 0" stroke="#f7f0e6" strokeWidth="2.8" strokeLinecap="round" />

      {/* Rosy terracotta cheeks */}
      <ellipse cx="42.5" cy="79.5" rx="4.2" ry="2.4" fill="#f0642b" opacity="0.92" />
      <ellipse cx="77.5" cy="79.5" rx="4.2" ry="2.4" fill="#f0642b" opacity="0.92" />

      {/* Terracotta bowl */}
      <path
        d="M17 79c0 24 17 37 43 37s43-13 43-37c-14 6-29 9-43 9s-29-3-43-9Z"
        fill="#ea5b22"
      />
      {/* Bowl foot */}
      <path d="M44 114h32c-2 6-6 9-16 9s-14-3-16-9Z" fill="#c94612" />
      {/* Subtle bowl shine */}
      <path d="M27 89c2 10 7 16 14 20" stroke="#ff9a6e" strokeWidth="4" strokeLinecap="round" opacity="0.45" />
    </svg>
  );
}
