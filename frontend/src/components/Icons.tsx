/* Monochrome line icons for the sample categories. All share one style:
   24x24 grid, 1.25px strokes, square-ish geometry, no fills. */
import type { ReactNode } from 'react'

export type CategoryKey =
  | 'stems'
  | 'kicks'
  | 'snares'
  | 'claps'
  | 'hats'
  | 'openhats'
  | 'cymbals'
  | 'percussion'
  | '808s'
  | 'vocals'
  | 'loops'
  | 'picks'
  | 'melodies'
  | 'fx'

const paths: Record<CategoryKey, ReactNode> = {
  stems: (
    <>
      <path d="M4 6h16M4 10h11M4 14h14M4 18h8" />
      <path d="M18 9v2M20 13v2M14 17v2" />
    </>
  ),
  kicks: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v1.5M12 20v1.5M2.5 12H4M20 12h1.5" />
    </>
  ),
  snares: (
    <>
      <ellipse cx="11" cy="11" rx="7" ry="2.5" />
      <path d="M4 11v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6" />
      <path d="M7 13.2v5M11 13.6v5.8M15 13.2v5" />
      <path d="M15 3l6 4M21 3l-4 6" />
    </>
  ),
  claps: (
    <>
      <path d="M8 20l-3-7 2-1 2 3V6.5a1.2 1.2 0 0 1 2.4 0V12" />
      <path d="M11.4 11V5a1.2 1.2 0 0 1 2.4 0v6.5M13.8 11.5V7a1.2 1.2 0 0 1 2.4 0v6.5c0 3-1.5 6.5-4.5 6.5H8" />
      <path d="M18.5 4.5l1.5-1.5M19.5 8h2M4 6l-1.5-1.5" />
    </>
  ),
  hats: (
    <>
      <path d="M4 9.5h16M6 9.5c1-1.6 3.4-2.5 6-2.5s5 .9 6 2.5" />
      <path d="M4 11h16M6 11c1 1.4 3.4 2 6 2s5-.6 6-2" />
      <path d="M12 13v8M9 21h6" />
    </>
  ),
  openhats: (
    <>
      <path d="M4 7h16M6 7c1-1.6 3.4-2.5 6-2.5s5 .9 6 2.5" />
      <path d="M4 12h16M6 12c1 1.4 3.4 2 6 2s5-.6 6-2" />
      <path d="M12 7v14M9 21h6" />
      <path d="M2.5 9.5h2M19.5 9.5h2" />
    </>
  ),
  cymbals: (
    <>
      <path d="M3 10.5l18-4M5 10c1.4 1.4 4.2 1.9 7.5 1.2S18 9 19 7.2" />
      <path d="M12 9.4V21M8.5 21h7" />
      <path d="M4 4.5l2 2M8 2.5l.6 2.6" />
    </>
  ),
  percussion: (
    <>
      <ellipse cx="10" cy="9" rx="5" ry="6" transform="rotate(-35 10 9)" />
      <path d="M13.5 13.5L20 20" />
      <path d="M8 7.5l.01 0M10.5 10l.01 0M7 10.5l.01 0" />
    </>
  ),
  '808s': (
    <>
      <path d="M3 12c1.2-6 2.6-6 3.8 0s2.6 6 3.8 0 2.4-3.6 3.4 0 2.2 2.2 3.2 0 1.6-1 2.8 0" />
      <path d="M3 20h18" />
    </>
  ),
  vocals: (
    <>
      <rect x="9" y="3" width="6" height="11" />
      <path d="M9 7h6M9 10h6" />
      <path d="M6 11v1a6 6 0 0 0 12 0v-1M12 18v3M9 21h6" />
    </>
  ),
  loops: (
    <>
      <path d="M4 12a6 6 0 0 1 6-6h8M15 3l3 3-3 3" />
      <path d="M20 12a6 6 0 0 1-6 6H6M9 21l-3-3 3-3" />
    </>
  ),
  picks: (
    <>
      <circle cx="6" cy="17" r="3" />
      <circle cx="6" cy="7" r="3" />
      <path d="M8.4 15.2L21 5M8.4 8.8L21 19" />
    </>
  ),
  melodies: (
    <>
      <path d="M9 18V5l10-2v13" />
      <rect x="5" y="16" width="4" height="3" />
      <rect x="15" y="14" width="4" height="3" />
      <path d="M9 9l10-2" />
    </>
  ),
  fx: (
    <>
      <path d="M3 19c5 0 9-3 12-11" />
      <path d="M12 7l3.2 1 1-3.2" />
      <path d="M18 3v2M18 9v2M15 7h-1M21 7h-1M3 15h2M3 11h1" />
    </>
  ),
}

export function CategoryIcon({ k, size = 22 }: { k: CategoryKey; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      {paths[k]}
    </svg>
  )
}

/** Logo emblem: a CD inside a round badge, with a blade cutting a slice out of it. */
export function Emblem({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" fill="#fff" stroke="var(--color-accent)" strokeWidth="4.5" />
      {/* the CD, minus a 50 degree slice */}
      <path d="M20 20 L20 7.5 A12.5 12.5 0 1 0 29.6 12 Z" fill="#c9ced3" />
      <circle cx="20" cy="20" r="8" fill="none" stroke="#e2e5e8" strokeWidth="0.75" />
      <circle cx="20" cy="20" r="3.2" fill="#fff" stroke="#9aa1a8" strokeWidth="0.75" />
      {/* the cut-out slice, pulled outward */}
      <path d="M22.4 16.6 L22.4 5.2 A12.5 12.5 0 0 1 32 9.7 Z" fill="#dfe2e5" />
      {/* blade */}
      <path d="M27.5 2.5 L33.5 8.5 L30.5 11.5 L24.5 5.5 Z" fill="var(--color-slate)" />
      <path d="M24.5 5.5 L30.5 11.5" stroke="#fff" strokeWidth="0.75" />
    </svg>
  )
}
