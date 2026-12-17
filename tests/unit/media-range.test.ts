import { describe, expect, it } from 'vitest'
import { parseRange, rangeResponse } from '../../server/media/range'

const FILE = new Uint8Array(Array.from({ length: 100 }, (_, i) => i))
const full = () => new Response(FILE, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': '100' } })
const ask = (range?: string) => new Request('http://app.local/video/x.mp4', { headers: range ? { Range: range } : {} })

describe('parseRange', () => {
  it('reads start-end, open-ended and suffix ranges, clamped to the file', () => {
    expect(parseRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 })
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 })
  })
  it('refuses what cannot be satisfied', () => {
    for (const h of ['bytes=100-', 'bytes=5-2', 'bytes=-', 'bytes=-0', 'items=0-1', 'bytes=a-b']) expect(parseRange(h, 100), h).toBeNull()
  })
})

describe('rangeResponse — what Safari needs to play a film', () => {
  it('bytes=0-1 → 206 with the two bytes, Content-Range and Accept-Ranges', async () => {
    const res = await rangeResponse(ask('bytes=0-1'), full())
    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 0-1/100')
    expect(res.headers.get('Content-Length')).toBe('2')
    expect(res.headers.get('Accept-Ranges')).toBe('bytes')
    expect(res.headers.get('Content-Type')).toBe('video/mp4')
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0, 1])
  })
  it('no Range → the whole file, 200, still saying it takes ranges', async () => {
    const res = await rangeResponse(ask(), full())
    expect(res.status).toBe(200)
    expect(res.headers.get('Accept-Ranges')).toBe('bytes')
    expect((await res.arrayBuffer()).byteLength).toBe(100)
  })
  it('a range past the end → 416 with the size', async () => {
    const res = await rangeResponse(ask('bytes=200-'), full())
    expect(res.status).toBe(416)
    expect(res.headers.get('Content-Range')).toBe('bytes */100')
  })
  it('a missing file passes through untouched', async () => {
    const res = await rangeResponse(ask('bytes=0-1'), new Response('nope', { status: 404 }))
    expect(res.status).toBe(404)
  })
})
