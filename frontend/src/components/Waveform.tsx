import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'

/* Only one sound plays at a time: starting one stops whatever was playing. */
let stopCurrent: (() => void) | null = null
export function claimPlayback(stop: () => void) {
  if (stopCurrent && stopCurrent !== stop) stopCurrent()
  stopCurrent = stop
}
export function releasePlayback(stop: () => void) {
  if (stopCurrent === stop) stopCurrent = null
}
export function stopAllPlayback() {
  stopCurrent?.()
  stopCurrent = null
}

export type WaveformHandle = { play: () => void; stop: () => void; toggle: () => void }

type Props = {
  url: string
  peaks: number[]
  duration: number
  height?: number
  onPlayingChange?: (playing: boolean) => void
}

/** Thin mid-grey waveform with an accent-coloured playhead. Audio loads only when played. */
export const Waveform = forwardRef<WaveformHandle, Props>(function Waveform(
  { url, peaks, duration, height = 40, onPlayingChange },
  ref,
) {
  const el = useRef<HTMLDivElement>(null)
  const ws = useRef<WaveSurfer | null>(null)
  const [playing, setPlaying] = useState(false)
  const stopRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!el.current) return
    const media = new Audio()
    media.preload = 'none'
    media.src = url
    const w = WaveSurfer.create({
      container: el.current,
      height,
      media,
      peaks: [peaks],
      duration,
      waveColor: '#9ba1a7',
      progressColor: '#6f767d',
      cursorColor: '#4b5e1e',
      cursorWidth: 1,
      barWidth: 1,
      barGap: 1,
      normalize: true,
      interact: true,
      dragToSeek: true,
    })
    ws.current = w
    const stop = () => {
      w.pause()
      w.setTime(0)
    }
    stopRef.current = stop
    w.on('play', () => {
      claimPlayback(stop)
      setPlaying(true)
    })
    w.on('pause', () => setPlaying(false))
    w.on('finish', () => {
      setPlaying(false)
      w.setTime(0)
    })
    w.on('interaction', () => {
      if (!w.isPlaying()) void w.play()
    })
    return () => {
      // wavesurfer doesn't own this <audio> element, so stop it ourselves; otherwise it keeps
      // playing after the page changes and a second copy starts when you come back.
      media.pause()
      releasePlayback(stop)
      w.destroy()
      media.removeAttribute('src')
      media.load()
    }
  }, [url, peaks, duration, height])

  useEffect(() => onPlayingChange?.(playing), [playing, onPlayingChange])

  useImperativeHandle(ref, () => ({
    play: () => void ws.current?.play(),
    stop: () => stopRef.current(),
    toggle: () => {
      if (ws.current?.isPlaying()) stopRef.current()
      else void ws.current?.play()
    },
  }))

  return <div ref={el} className="w-full cursor-pointer" />
})

/** Static mini waveform for list thumbnails (no audio attached). Stretches to its container's width. */
export function PeaksThumb({ peaks, width = 200, height = 24 }: { peaks: number[]; width?: number; height?: number }) {
  const step = peaks.length / width
  const bars: string[] = []
  for (let x = 0; x < width; x += 2) {
    let m = 0
    for (let i = Math.floor(x * step); i < Math.floor((x + 2) * step); i++) m = Math.max(m, peaks[i] ?? 0)
    const h = Math.max(1, m * (height - 2))
    bars.push(`M${x + 0.5} ${(height - h) / 2}v${h}`)
  }
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      width="100%"
      height={height}
      aria-hidden="true"
      className="block"
    >
      <path d={bars.join('')} stroke="#9ba1a7" strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
