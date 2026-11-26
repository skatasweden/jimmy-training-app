import { describe, it, expect, vi } from 'vitest'
import { outputSize, prepareVideo, retryBitrate, VIDEO_MIN_BITRATE, VIDEO_TARGET_BYTES, VIDEO_UPLOAD_MAX_BYTES, VideoError, videoBitrateFor } from './video-convert'

/** lib/video-convert.ts — the sizes and the fallback without WebCodecs (spec 2026-11-26 §5.4). */
describe('video conversion rules', () => {
  it('the bitrate keeps video + audio inside 48 MB for the whole duration, capped at 5 Mbit/s', () => {
    expect(videoBitrateFor(10)).toBe(5_000_000) // a short clip does not need more
    for (const s of [30, 60, 120, 180]) expect(((videoBitrateFor(s) + 128_000) * s) / 8, `${s}s`).toBeLessThanOrEqual(VIDEO_TARGET_BYTES)
    // a long clip uses the room it has (the cap no longer bites)
    for (const s of [120, 180]) expect(((videoBitrateFor(s) + 128_000) * s) / 8, `${s}s`).toBeGreaterThan(VIDEO_TARGET_BYTES * 0.9)
    expect(videoBitrateFor(0)).toBe(5_000_000)
  })

  it('an overshoot past the cap gets one more pass at a bitrate scaled down by the miss, 10 % lower again', () => {
    const first = videoBitrateFor(180)
    const overshoot = 53 * 1024 * 1024
    const retry = retryBitrate(first, overshoot)!
    expect(retry).toBe(Math.round(first * (VIDEO_TARGET_BYTES / overshoot) * 0.9))
    // the same overshoot at the retry bitrate lands under the target
    expect(overshoot * (retry / first)).toBeLessThan(VIDEO_TARGET_BYTES)
    expect(retryBitrate(500_000, 200 * 1024 * 1024)).toBe(VIDEO_MIN_BITRATE) // never under the floor
    expect(retryBitrate(VIDEO_MIN_BITRATE, overshoot)).toBeNull() // already at the floor: nothing to gain
  })

  it('720p: the short edge at most 720, the aspect kept, both sides even', () => {
    expect(outputSize(1920, 1080)).toEqual({ width: 1280, height: 720 })
    expect(outputSize(1080, 1920)).toEqual({ width: 720, height: 1280 })
    expect(outputSize(3840, 2160)).toEqual({ width: 1280, height: 720 })
    expect(outputSize(640, 360)).toEqual({ width: 640, height: 360 }) // never scaled up
    expect(outputSize(1081, 1921)).toEqual({ width: 720, height: 1280 })
  })

  it('without WebCodecs: a file ≤ 50 MB goes as it is, a bigger one asks to shorten the film', async () => {
    vi.useFakeTimers()
    const small = new File([new Uint8Array(1024)], 'a.mp4', { type: 'video/mp4' })
    const p = prepareVideo(small)
    await vi.runAllTimersAsync()
    const ok = await p
    expect(ok).toMatchObject({ converted: false })
    expect(ok.video).toBe(small)

    const big = new File([new Uint8Array(8)], 'b.mov', { type: 'video/quicktime' })
    Object.defineProperty(big, 'size', { value: VIDEO_UPLOAD_MAX_BYTES + 1 })
    const q = prepareVideo(big).catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    const err = await q
    expect(err).toBeInstanceOf(VideoError)
    expect((err as VideoError).code).toBe('too_big')
    vi.useRealTimers()
  })
})
