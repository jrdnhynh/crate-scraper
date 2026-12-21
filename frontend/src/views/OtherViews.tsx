import { DESKTOP_DOWNLOAD_URL, inBrowser, inDesktopApp } from '../mode'
import { useState } from 'react'
import { api, APP_PIPELINE_VERSION, fmtDate, fmtTime, type JobSummary } from '../api'
import { GLOSSARY } from '../glossary'
import { HeadLink, Panel, PanelHead } from '../components/ui'

export function HistoryView({
  jobs,
  error,
  onOpen,
  onChanged,
}: {
  jobs: JobSummary[] | null
  error: string | null
  onOpen: (id: string) => void
  onChanged: () => void
}) {
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function remove(id: string) {
    setBusy(id)
    try {
      await api.deleteJob(id)
      onChanged()
    } finally {
      setBusy(null)
      setConfirm(null)
    }
  }

  return (
    <Panel
      label="History"
      head={
        <PanelHead chip="Recently scraped">
          <HeadLink onClick={onChanged}>Refresh</HeadLink>
        </PanelHead>
      }
      bodyClassName="p-0"
    >
      {error && <p className="bg-white px-[8px] py-[6px] text-warn">{error}</p>}
      {jobs && jobs.length === 0 && (
        <p className="px-[8px] py-[10px] text-ink-2">
          No songs yet. Kits you make are saved on this computer, so you can come back without re-analyzing.
        </p>
      )}
      <ul className="rows scroll max-h-[620px]">
        {jobs?.map((j) => (
          <li key={j.id} className="flex flex-wrap items-center gap-x-[12px] gap-y-[2px] px-[8px] py-[6px]">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(j.id)}>
              <div className="truncate font-bold">{j.title}</div>
              <div className="pix truncate text-ink-2">
                {fmtDate(j.created_at)}
                {j.status === 'done' && ` / ${j.bpm} BPM / ${j.key} / ${fmtTime(j.duration)} / ${j.sample_count} sounds`}
                {j.status === 'running' && ` / ${Math.round(j.progress)}% ${j.step}`}
                {j.status === 'queued' && ' / waiting in line'}
                {j.status === 'error' && ' / failed'}
              </div>
            </button>
            <div className="flex gap-x-[2px]">
              <HeadLink onClick={() => onOpen(j.id)}>+ Open</HeadLink>
              {j.status === 'done' && (j.pipeline_version ?? 1) < APP_PIPELINE_VERSION && (
                <HeadLink
                  disabled={busy === j.id}
                  title="Add the sounds from the newest version (re-uses the stems, takes seconds)"
                  onClick={() => {
                    setBusy(j.id)
                    api
                      .reanalyze(j.id)
                      .then(() => onOpen(j.id))
                      .finally(() => setBusy(null))
                  }}
                >
                  + Update
                </HeadLink>
              )}
              {confirm === j.id ? (
                <>
                  <span className="pix self-center text-warn">Delete?</span>
                  <HeadLink disabled={busy === j.id} onClick={() => void remove(j.id)}>
                    Yes
                  </HeadLink>
                  <HeadLink onClick={() => setConfirm(null)}>No</HeadLink>
                </>
              ) : (
                <HeadLink disabled={j.status === 'running'} onClick={() => setConfirm(j.id)}>
                  Delete
                </HeadLink>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

export function AboutView() {
  return (
    <div className="grid grid-cols-1 gap-x-[16px] md:grid-cols-[1fr_1fr] md:items-start">
      <Panel label="About" head={<PanelHead chip="About" />} bodyClassName="p-[10px]">
        <h1 className="display mb-[10px] text-[34px]">crate scraper.</h1>
        <p className="mb-[8px]">
          Drop in a song you ripped from a CD you own and Crate Scraper turns it into a sample kit for your own beats. An AI
          model (Demucs) splits the song into drums, bass, vocals and melody, then the app measures the tempo and key so
          everything is labeled and ready to drop into your DAW.
        </p>
        <p className="mb-[8px]">
          {inBrowser() ? (
            <>
              Everything runs on your own computer, inside this app. Your songs are never uploaded anywhere: the AI model
              runs on your graphics card when the browser allows it (WebGPU), and kits are saved in this browser's private
              storage. The History tab lists them. Clearing this site's data in your browser settings deletes them, so
              download the kits you want to keep.
            </>
          ) : (
            <>
              Everything runs on your computer. Nothing is uploaded anywhere. Kits are saved in the <code>data</code> folder
              next to the app, and the History tab lists them.
            </>
          )}
        </p>
        {inBrowser() && !inDesktopApp() && (
          <p className="mb-[8px]">
            <a className="btn pix" href={DESKTOP_DOWNLOAD_URL}>
              ▸ Download the Windows app
            </a>{' '}
            <span className="text-ink-2">
              (about 215 MB). The same app with its own icon. It opens straight away and keeps the AI model built in.
              Windows may say it protected your PC: click More info, then Run anyway.
            </span>
          </p>
        )}
        <p className="text-ink-2">
          Sampling note: owning the CD lets you make samples for your own use. If you release a track that uses them, you
          may need to clear the sample with the rights holders.
        </p>
      </Panel>
      <Panel label="Glossary" head={<PanelHead chip="Words, explained" />} bodyClassName="p-0">
        <dl className="rows scroll max-h-[420px]">
          {Object.values(GLOSSARY).map((g) => (
            <div key={g.term} className="px-[8px] py-[5px]">
              <dt className="font-bold">{g.term}</dt>
              <dd className="text-ink-2">{g.text}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  )
}
