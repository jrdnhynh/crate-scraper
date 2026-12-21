/* Faint technical line art behind everything: diagonal lines, crosshair marks on a
   grid, stippled rectangles, thin vertical bars and dot pairs. All SVG, very low contrast. */

export function Backdrop() {
  const ink = '#9a9a92'
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <svg width="100%" height="100%" className="absolute inset-0" style={{ opacity: 0.22 }}>
        <defs>
          <pattern id="cross" width="136" height="136" patternUnits="userSpaceOnUse">
            <path d="M68 62v12M62 68h12" stroke="#fff" strokeWidth="1.2" />
          </pattern>
          <pattern id="stipple" width="4" height="4" patternUnits="userSpaceOnUse">
            <rect width="1" height="1" fill={ink} />
          </pattern>
          <pattern id="bars" width="5" height="10" patternUnits="userSpaceOnUse">
            <rect width="1" height="10" fill={ink} />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#cross)" />
      </svg>

      {/* A fixed 1400px-wide drawing, centred, so the art lines up with the layout grid. */}
      <svg
        viewBox="0 0 1400 1000"
        preserveAspectRatio="xMidYMin slice"
        className="absolute inset-0 h-full w-full"
        style={{ opacity: 0.32 }}
      >
        <g stroke={ink} strokeWidth="1" fill="none">
          <path d="M120 0 L520 400M160 0 L560 400M0 620 L340 960" />
          <path d="M760 0 L1060 300M1180 640 L1400 860M900 1000 L1150 750" />
          <path d="M260 120 H360M260 124 H330" />
          <path d="M1040 520 H1180M1040 524 H1120" />
          <path d="M560 60 V200M566 60 V160" />
          <rect x="70" y="640" width="60" height="120" />
        </g>
        <rect x="210" y="20" width="40" height="150" fill="url(#bars)" />
        <rect x="1240" y="90" width="18" height="90" fill="url(#stipple)" />
        <rect x="70" y="40" width="22" height="70" fill="url(#stipple)" />
        <rect x="140" y="640" width="30" height="100" fill="url(#bars)" />
        <rect x="1200" y="760" width="22" height="70" fill="url(#stipple)" />
        <rect x="430" y="850" width="140" height="40" fill="url(#stipple)" />
        <g fill={ink}>
          <circle cx="1140" cy="296" r="2" />
          <circle cx="1152" cy="296" r="2" />
          <circle cx="52" cy="660" r="2" />
          <circle cx="64" cy="660" r="2" />
          <circle cx="1310" cy="590" r="2" />
          <circle cx="1322" cy="590" r="2" />
        </g>
        <g stroke="#fff" strokeWidth="1.4">
          <path d="M272 64v12M266 70h12M548 64v12M542 70h12M1100 700v12M1094 706h12M330 540v12M324 546h12" />
        </g>
      </svg>

      {/* Light vertical band on the right, like the original site. */}
      <div
        className="absolute top-0 bottom-0 hidden min-[1100px]:block"
        style={{
          left: 'calc(50% + 492px)',
          right: 0,
          background: 'linear-gradient(90deg, #f7f7f4 0, #f1f1ed 40px, #ecece7 100%)',
          borderLeft: '1px solid #fff',
        }}
      >
        <div className="absolute" style={{ left: 30, top: 220, width: 120, height: 170, background: '#e2e3df' }} />
        <div className="absolute" style={{ left: 60, top: 380, width: 150, height: 1, background: '#d5d6d1' }} />
        <div className="absolute" style={{ left: 40, top: 410, width: 6, height: 80, background: '#e0e1dc' }} />
      </div>
    </div>
  )
}
