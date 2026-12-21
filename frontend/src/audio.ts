/* Instant playback for short sounds (one-shots) through the Web Audio API.
   Buffers are decoded once and cached, so re-triggering a hit has no delay. */
import { claimPlayback } from './components/Waveform'

let ctx: AudioContext | null = null
const buffers = new Map<string, Promise<AudioBuffer>>()
const decoded = new Map<string, AudioBuffer>() // ready to play with zero delay

export function audioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext({ latencyHint: 'interactive' })
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

export function loadBuffer(url: string): Promise<AudioBuffer> {
  let p = buffers.get(url)
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Couldn't load sound (${r.status})`)
        return r.arrayBuffer()
      })
      .then((data) => audioContext().decodeAudioData(data))
      .then((buf) => {
        decoded.set(url, buf)
        return buf
      })
    p.catch(() => buffers.delete(url))
    buffers.set(url, p)
  }
  return p
}

/** Warm the cache, e.g. when a list of one-shots appears. */
export function preload(urls: string[]) {
  for (const u of urls.slice(0, 64)) void loadBuffer(u).catch(() => {})
}

/** Play a sound once (or on repeat with `loop`). Returns a stop function. Stops whatever else was playing. */
export async function playOnce(url: string, onEnd?: () => void, loop = false): Promise<() => void> {
  return playBuffer(await loadBuffer(url), onEnd, loop)
}

/** Play an already-decoded buffer (e.g. an edit preview). Same rules as playOnce. */
export function playBuffer(buf: AudioBuffer, onEnd?: () => void, loop = false): () => void {
  const c = audioContext()
  const src = c.createBufferSource()
  src.buffer = buf
  src.loop = loop
  src.connect(c.destination)
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    try {
      src.stop()
    } catch {
      /* already stopped */
    }
    onEnd?.()
  }
  src.onended = () => {
    if (!stopped) {
      stopped = true
      onEnd?.()
    }
  }
  claimPlayback(stop)
  src.start()
  return stop
}

/** Decode bytes (e.g. a preview from the server) without caching them. */
export function decodeBytes(data: ArrayBuffer): Promise<AudioBuffer> {
  return audioContext().decodeAudioData(data)
}

/* ---------- Pads: many sounds at once, each pad re-triggers itself ---------- */
const padVoices = new Map<number, AudioBufferSourceNode>()
let padBus: GainNode | null = null

function bus(): GainNode {
  const c = audioContext()
  if (!padBus) {
    padBus = c.createGain()
    padBus.gain.value = 0.9
    padBus.connect(c.destination)
  }
  return padBus
}

/** Play a pad. Hitting the same pad again cuts its previous hit (like an MPC "mono" pad);
 *  different pads overlap freely. Returns false if the sound isn't loaded yet. */
export function playPad(pad: number, url: string): boolean {
  const c = audioContext()
  const ready = decoded.get(url)
  const start = (buf: AudioBuffer) => {
    padVoices.get(pad)?.stop()
    const src = c.createBufferSource()
    src.buffer = buf
    src.connect(bus())
    src.onended = () => {
      if (padVoices.get(pad) === src) padVoices.delete(pad)
    }
    padVoices.set(pad, src)
    src.start()
  }
  if (ready) {
    start(ready)
    return true
  }
  void loadBuffer(url).then(start).catch(() => {})
  return false
}

export function stopAllPads() {
  for (const v of padVoices.values()) {
    try {
      v.stop()
    } catch {
      /* already stopped */
    }
  }
  padVoices.clear()
}

/* ---------- Metronome: Web Audio clock with look-ahead scheduling ---------- */
export class Metronome {
  private timer: number | null = null
  private next = 0
  private beat = 0
  bpm = 120
  beatsPerBar = 4
  onBeat?: (beat: number) => void

  get running() {
    return this.timer !== null
  }

  start() {
    if (this.timer !== null) return
    const c = audioContext()
    this.beat = 0
    this.next = c.currentTime + 0.06
    this.timer = window.setInterval(() => this.schedule(), 25)
  }

  stop() {
    if (this.timer !== null) window.clearInterval(this.timer)
    this.timer = null
  }

  private schedule() {
    const c = audioContext()
    while (this.next < c.currentTime + 0.12) {
      const accent = this.beat % this.beatsPerBar === 0
      const osc = c.createOscillator()
      const g = c.createGain()
      osc.frequency.value = accent ? 1760 : 1175
      g.gain.setValueAtTime(accent ? 0.35 : 0.2, this.next)
      g.gain.exponentialRampToValueAtTime(0.0001, this.next + 0.05)
      osc.connect(g).connect(c.destination)
      osc.start(this.next)
      osc.stop(this.next + 0.06)
      const beatNo = this.beat % this.beatsPerBar
      const delay = Math.max(0, (this.next - c.currentTime) * 1000)
      window.setTimeout(() => this.onBeat?.(beatNo), delay)
      this.next += 60 / this.bpm
      this.beat++
    }
  }
}
