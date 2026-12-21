/* Page chrome: logo, nav tabs, tagline strip, category tiles, footer. */
import type { Health, Job } from '../api'
import { CATEGORIES } from '../categories'
import { CategoryIcon, Emblem, type CategoryKey } from './Icons'
import { Panel } from './ui'
import { DESKTOP_DOWNLOAD_URL, inBrowser, inDesktopApp } from '../mode'

const NAV = [
  ['upload', 'Upload'],
  ['kit', 'Kits'],
  ['pads', 'Pads'],
  ['history', 'History'],
  ['about', 'About'],
] as const

export function Header({ route, go }: { route: string; go: (p: string) => void }) {
  return (
    <header className="mb-[34px] grid grid-cols-1 gap-[16px] md:grid-cols-[1fr_330px] md:items-end">
      <div>
        <a href="#/upload" className="mb-[10px] flex items-center gap-[8px] no-underline" aria-label="Crate Scraper home">
          <Emblem size={34} />
          <span className="pix pix-16 text-ink">Crate Scraper</span>
        </a>
        <nav className="grid w-full max-w-[350px] grid-cols-3 gap-x-[2px] gap-y-[2px]" aria-label="Main">
          {NAV.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`nav-tab pix ${route === key ? 'active' : ''}`}
              aria-current={route === key ? 'page' : undefined}
              onClick={() => go(key)}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>
      <div className="flex items-stretch bg-white px-[6px] py-[4px]">
        <svg width="7" height="9" className="mt-[3px] mr-[8px] shrink-0" aria-hidden="true">
          <path d="M0 0 L7 4.5 L0 9Z" fill="var(--color-slate)" />
        </svg>
        <div className="ml-auto text-right">
          <div className="pix text-slate">▸ Drop in a track, get a kit</div>
          <div className="pix text-ink-2">Sample kits from your CD collection</div>
        </div>
      </div>
    </header>
  )
}

export function CategoryTiles({
  job,
  active,
  onPick,
}: {
  job: Job | null
  active: CategoryKey | null
  onPick: (k: CategoryKey | null) => void
}) {
  const counts = new Map<string, number>()
  for (const s of job?.samples ?? []) counts.set(s.category, (counts.get(s.category) ?? 0) + 1)
  return (
    <Panel label="Sounds" bodyClassName="p-[3px]">
      <div className="grid grid-cols-[repeat(auto-fill,34px)] gap-[2px] md:grid-cols-2" role="toolbar" aria-label="Filter by sound type">
        {CATEGORIES.map((c) => {
          const n = counts.get(c.key) ?? 0
          const tip = n ? `${c.label} (${n})` : job ? `${c.label}: none yet` : c.label
          return (
            <button
              key={c.key}
              type="button"
              className={`tile ${active === c.key ? 'active' : ''}`}
              disabled={!n}
              title={tip}
              aria-label={tip}
              aria-pressed={active === c.key}
              onClick={() => onPick(active === c.key ? null : c.key)}
            >
              <CategoryIcon k={c.key} />
            </button>
          )
        })}
        <button
          type="button"
          className={`tile ${active === null && job ? 'active' : ''}`}
          disabled={!job}
          title="Show all"
          aria-label="Show all sounds"
          onClick={() => onPick(null)}
        >
          <span className="pix">All</span>
        </button>
      </div>
    </Panel>
  )
}

export function Footer({ health, down }: { health: Health | null; down: boolean }) {
  let engine = 'Checking engine…'
  if (down) engine = 'Engine not reachable'
  else if (health?.engine === 'browser')
    engine = `Stem engine: Demucs / ${health.gpu ? `GPU${health.gpu_name ? ` (${health.gpu_name.replace(/^NVIDIA (GeForce )?/i, '')})` : ''}` : 'CPU (no WebGPU)'}`
  else if (health) engine = `Stem engine: ${health.demucs ? 'Demucs' : 'Rough (Demucs missing)'} / ${health.gpu ? `GPU${health.gpu_name ? ` (${health.gpu_name.replace(/^NVIDIA (GeForce )?/, '')})` : ''}` : 'CPU'}`
  return (
    <footer className="mt-[6px] mb-[40px] flex flex-wrap justify-between gap-[8px] text-ink-2">
      <span className="pix">
        + Crate Scraper / runs on your own computer / for music you own
        {inBrowser() && !inDesktopApp() && (
          <>
            {' / '}
            <a className="underline" href={DESKTOP_DOWNLOAD_URL} title="Crate Scraper for Windows: opens straight away and uses your graphics card">
              ▸ Get the Windows app
            </a>
          </>
        )}
      </span>
      <span className={`pix ${down ? 'text-warn' : ''}`}>{engine}</span>
    </footer>
  )
}
