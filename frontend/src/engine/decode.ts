import { call } from './client'

/**
 * Decode a song to raw 44.1 kHz stereo float32 (left channel then right), the ".f32" format
 * the Python side reads. The browser decodes (and resamples) MP3, M4A, FLAC and WAV itself;
 * anything it can't (AIFF in most browsers) goes through libsndfile in the engine instead.
 */
export async function decodeToF32(file: Blob): Promise<Uint8Array> {
  const bytes = await file.arrayBuffer()
  try {
    const ctx = new OfflineAudioContext(2, 1, 44100)
    const buf = await ctx.decodeAudioData(bytes.slice(0))
    const n = buf.length
    const out = new Float32Array(2 * n)
    out.set(buf.getChannelData(0), 0)
    out.set(buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0), n)
    return new Uint8Array(out.buffer)
  } catch {
    try {
      const raw = await call<ArrayBuffer>('decode', { data: new Uint8Array(bytes) }, [bytes])
      return new Uint8Array(raw)
    } catch {
      throw new Error("Could not read this audio file. Try converting it to WAV or FLAC first.")
    }
  }
}
