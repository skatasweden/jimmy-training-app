/**
 * Video in the browser before upload (spec 2026-11-26 social §5.4, docs/RUNTIME-PARITY.md
 * escalation rule 1: media work happens on the client, never in the Worker).
 *
 * A phone video is converted with WebCodecs through `mediabunny` to 720p H.264 + AAC in an mp4,
 * with a video bitrate computed from the duration so the file stays ≤ 48 MB (the server's cap is
 * 50 MB). If the encoder overshoots past 50 MB anyway, one more pass runs at a lower bitrate.
 * Longer than 3 minutes is refused. A poster frame (JPEG) is taken from the video too.
 *
 * Without WebCodecs (or when the browser cannot encode H.264): the ORIGINAL file is uploaded if it
 * is already ≤ 50 MB, else the person is asked to shorten it. `mediabunny` is loaded on demand, so
 * it never weighs on the first paint.
 */
export const VIDEO_MAX_SECONDS = 180
export const VIDEO_TARGET_BYTES = 48 * 1024 * 1024
export const VIDEO_UPLOAD_MAX_BYTES = 50 * 1024 * 1024
export const VIDEO_MAX_SHORT_EDGE = 720
export const VIDEO_AUDIO_BITRATE = 128_000
export const VIDEO_MAX_BITRATE = 5_000_000
export const VIDEO_MIN_BITRATE = 400_000
export const POSTER_MAX_EDGE = 720

export type VideoErrorCode = 'too_long' | 'too_big' | 'unreadable'

export class VideoError extends Error {
  constructor(public readonly code: VideoErrorCode) {
    super(`video: ${code}`)
    this.name = 'VideoError'
  }
}

export interface PreparedVideo {
  video: Blob
  /** A JPEG of a frame near the start; null when none could be taken (the upload goes on without). */
  poster: Blob | null
  /** true = converted to 720p mp4 here; false = the original file is sent as it is. */
  converted: boolean
}

/**
 * The video bitrate (bits/s) that keeps `seconds` of video + AAC audio inside the target size,
 * with 4 % for the container. Capped: a short clip does not need more than 5 Mbit/s at 720p.
 */
export function videoBitrateFor(seconds: number, audioBitrate = VIDEO_AUDIO_BITRATE): number {
  const s = Math.max(1, seconds)
  const budget = (VIDEO_TARGET_BYTES * 8 * 0.96) / s - audioBitrate
  return Math.round(Math.min(VIDEO_MAX_BITRATE, Math.max(VIDEO_MIN_BITRATE, budget)))
}

/** The output size: the short edge at most 720, the aspect kept, both even (H.264 needs even sizes). */
export function outputSize(width: number, height: number, maxShort = VIDEO_MAX_SHORT_EDGE): { width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  const scale = Math.min(1, maxShort / Math.max(1, Math.min(width, height)))
  return { width: even(width * scale), height: even(height * scale) }
}

export function hasWebCodecs(): boolean {
  return typeof window !== 'undefined' && typeof (window as { VideoEncoder?: unknown }).VideoEncoder === 'function' && typeof (window as { VideoDecoder?: unknown }).VideoDecoder === 'function'
}

/** How long the <video> element fallbacks wait for the browser before giving up (null). */
const ELEMENT_TIMEOUT_MS = 10_000

/** Duration from the browser's own <video> element — the fallback when mediabunny cannot read the file. */
function durationFromElement(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') { resolve(null); return }
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    let settled = false
    const done = (d: number | null) => { if (settled) return; settled = true; window.clearTimeout(timer); URL.revokeObjectURL(url); resolve(d) }
    const timer = window.setTimeout(() => done(null), ELEMENT_TIMEOUT_MS)
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : null)
    v.onerror = () => done(null)
    v.src = url
  })
}

/** A poster frame with the browser's own decoder (<video> + canvas) — used when WebCodecs is not there. */
function posterFromElement(file: Blob): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') { resolve(null); return }
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    let settled = false
    const done = (b: Blob | null) => { if (settled) return; settled = true; window.clearTimeout(timer); URL.revokeObjectURL(url); resolve(b) }
    const timer = window.setTimeout(() => done(null), ELEMENT_TIMEOUT_MS)
    v.preload = 'auto'
    v.muted = true
    v.playsInline = true
    v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2) }
    v.onseeked = () => {
      const { width, height } = scaleTo(v.videoWidth, v.videoHeight, POSTER_MAX_EDGE)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx || width === 0) { done(null); return }
      ctx.drawImage(v, 0, 0, width, height)
      canvas.toBlob((b) => done(b), 'image/jpeg', 0.8)
    }
    v.onerror = () => done(null)
    v.src = url
  })
}

function scaleTo(w: number, h: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(1, w, h))
  return { width: Math.round(w * scale), height: Math.round(h * scale) }
}

async function canvasToJpeg(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Blob | null> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 }).catch(() => null)
  return new Promise((resolve) => (canvas as HTMLCanvasElement).toBlob((b) => resolve(b), 'image/jpeg', 0.8))
}

/** The original file when it fits, else "shorten it" — the path without WebCodecs. */
async function fallback(file: File, duration: number | null): Promise<PreparedVideo> {
  if (duration !== null && duration > VIDEO_MAX_SECONDS + 0.5) throw new VideoError('too_long')
  if (file.size > VIDEO_UPLOAD_MAX_BYTES) throw new VideoError('too_big')
  return { video: file, poster: await posterFromElement(file), converted: false }
}

/**
 * Prepare one video for upload. `onProgress` gets 0..1 while converting. Throws `VideoError`
 * (`too_long` over 3 minutes, `too_big` when it cannot be converted and is over 50 MB,
 * `unreadable` when nothing can read it and it is too big to send as it is).
 */
export async function prepareVideo(file: File, onProgress?: (fraction: number) => void): Promise<PreparedVideo> {
  if (!hasWebCodecs()) return fallback(file, await durationFromElement(file))

  const mb = await import('mediabunny')
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  let duration: number
  let track: Awaited<ReturnType<typeof input.getPrimaryVideoTrack>>
  try {
    track = await input.getPrimaryVideoTrack()
    duration = await input.computeDuration()
  } catch {
    return fallback(file, await durationFromElement(file))
  }
  if (!track) return fallback(file, await durationFromElement(file))
  if (duration > VIDEO_MAX_SECONDS + 0.5) throw new VideoError('too_long')

  const size = outputSize(track.displayWidth, track.displayHeight)
  const bitrate = videoBitrateFor(duration)
  const [videoOk, audioOk] = await Promise.all([
    mb.canEncodeVideo('avc', { width: size.width, height: size.height, bitrate }).catch(() => false),
    mb.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: VIDEO_AUDIO_BITRATE }).catch(() => false),
  ])
  if (!videoOk) return fallback(file, duration)

  // The poster first (a frame near the start, small) — a failure here never stops the video.
  let poster: Blob | null = null
  try {
    const p = scaleTo(track.displayWidth, track.displayHeight, POSTER_MAX_EDGE)
    const sink = new mb.CanvasSink(track, { width: p.width, height: p.height, fit: 'fill' })
    const frame = await sink.getCanvas(Math.min(0.5, duration / 2))
    if (frame) poster = await canvasToJpeg(frame.canvas)
  } catch {
    poster = null
  }

  /** One pass at `rate`. null = it could not run. */
  const convert = async (rate: number): Promise<Blob | null> => {
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new mb.BufferTarget() })
    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: { codec: 'avc', width: size.width, height: size.height, fit: 'fill', bitrate: rate, forceTranscode: true },
      audio: audioOk ? { codec: 'aac', bitrate: VIDEO_AUDIO_BITRATE, forceTranscode: true } : { discard: true },
      showWarnings: false,
    })
    if (!conversion.isValid) return null
    conversion.onProgress = (p) => onProgress?.(Math.max(0, Math.min(1, p)))
    try {
      await conversion.execute()
    } catch {
      return null
    }
    const buffer = (output.target as InstanceType<typeof mb.BufferTarget>).buffer
    return buffer ? new Blob([buffer], { type: 'video/mp4' }) : null
  }

  let video = await convert(bitrate)
  if (!video) return fallback(file, duration)
  // The encoder's bitrate is a target, not a ceiling: noisy footage at a low bitrate can overshoot.
  // When that pushes the file over the server's cap, convert once more at a bitrate scaled down by
  // the overshoot (with 10 % to spare). Rare; the progress bar simply runs a second time.
  if (video.size > VIDEO_UPLOAD_MAX_BYTES && file.size > VIDEO_UPLOAD_MAX_BYTES) {
    const retry = retryBitrate(bitrate, video.size)
    if (retry !== null) video = (await convert(retry)) ?? video
  }
  // A conversion that came out bigger than the original (already small and efficient) — send the original if it fits.
  if (video.size > VIDEO_UPLOAD_MAX_BYTES) {
    if (file.size <= VIDEO_UPLOAD_MAX_BYTES) return { video: file, poster, converted: false }
    throw new VideoError('too_big')
  }
  onProgress?.(1)
  return { video, poster, converted: true }
}

/**
 * The bitrate for a second pass when the first came out at `actualBytes`, over the cap: the first
 * bitrate scaled by how far it missed the target, 10 % lower again. null when that would go under
 * the floor — a second pass would then not get smaller, so the person is asked to shorten it.
 */
export function retryBitrate(firstBitrate: number, actualBytes: number): number | null {
  const scaled = Math.round(firstBitrate * (VIDEO_TARGET_BYTES / Math.max(1, actualBytes)) * 0.9)
  if (firstBitrate <= VIDEO_MIN_BITRATE) return null
  return Math.max(VIDEO_MIN_BITRATE, scaled)
}
