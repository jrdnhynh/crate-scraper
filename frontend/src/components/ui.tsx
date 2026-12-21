import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { GLOSSARY } from '../glossary'

/** A panel: thick white border, grey inside, a white label tab hanging under the bottom-left corner. */
export function Panel({
  label,
  head,
  children,
  className = '',
  bodyClassName = 'p-[6px]',
}: {
  label?: string
  head?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={`panel ${className}`}>
      {head}
      <div className={bodyClassName}>{children}</div>
      {label && <div className="panel-tab pix">{label}</div>}
    </section>
  )
}

/** Thin header strip: slate chip on the left, small text-button links on the right. */
export function PanelHead({ chip, children }: { chip: ReactNode; children?: ReactNode }) {
  return (
    <div className="panel-head">
      <span className="chip pix">{chip}</span>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-x-[2px]">{children}</div>
    </div>
  )
}

export function HeadLink({
  children,
  onClick,
  href,
  download,
  disabled,
  on,
  title,
}: {
  children: ReactNode
  onClick?: () => void
  href?: string
  download?: boolean
  disabled?: boolean
  on?: boolean
  title?: string
}) {
  const cls = `head-link pix ${on ? 'on' : ''}`
  if (href && !disabled)
    return (
      <a className={cls} href={href} download={download} title={title}>
        {children}
      </a>
    )
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  )
}

/** Small pixel caps with a "+" or "▸" marker in front. */
export function Marker({ m = '+', children }: { m?: '+' | '▸'; children: ReactNode }) {
  return (
    <span className="pix">
      <span className="mr-[3px]">{m}</span>
      {children}
    </span>
  )
}

/** A producer term with a plain-English tooltip on hover or focus.
 *  The tip is drawn on top of the page (not inside the panel), and kept inside the
 *  window, so it is never cut off by a scrolling list or the edge of the screen. */
export function Term({ k, children }: { k: keyof typeof GLOSSARY | string; children?: ReactNode }) {
  const entry = GLOSSARY[k]
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  // A fixed-position tip would drift if the page or a list scrolls, so just close it.
  useEffect(() => {
    if (!pos) return
    const close = () => setPos(null)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [pos])
  if (!entry) return <>{children}</>
  const TIP_W = 220
  const show = () => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    const margin = 8
    const left = Math.min(Math.max(margin, r.left), window.innerWidth - TIP_W - margin)
    // Below the word, or above it when there isn't room underneath.
    const below = r.bottom + 4
    const top = below + 120 > window.innerHeight ? Math.max(margin, r.top - 4 - 120) : below
    setPos({ left, top })
  }
  const hide = () => setPos(null)
  return (
    <span
      ref={ref}
      className="term"
      tabIndex={0}
      aria-describedby={pos ? id : undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children ?? entry.term}
      {pos &&
        createPortal(
          <span
            role="tooltip"
            id={id}
            className="tip block"
            style={{ position: 'fixed', left: pos.left, top: pos.top, width: TIP_W, zIndex: 100, pointerEvents: 'none' }}
          >
            <span className="block bg-slate px-[5px] py-[2px] text-white">
              <span className="pix">? {entry.term}</span>
            </span>
            <span className="block p-[6px]">{entry.text}</span>
          </span>,
          document.body,
        )}
    </span>
  )
}

/** Label + value pair, e.g. BPM 92. */
export function Stat({ label, value, term }: { label: string; value: ReactNode; term?: string }) {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className="pix text-ink-2">{term ? <Term k={term}>{label}</Term> : label}</span>
      <span className="text-[13px] font-bold text-ink">{value}</span>
    </div>
  )
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div>
      <div className="mb-[3px] flex justify-between">
        <span className="pix">{label}</span>
        <span className="pix">{Math.round(pct)}%</span>
      </div>
      <div className="progress-track" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
