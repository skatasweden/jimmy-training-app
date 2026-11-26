import { describe, it, expect } from 'vitest'
import { imageSize } from '../../server/media/dimensions'
import { JPEG_STUB, PNG_1X1 } from '../helpers/media'

/** A PNG header (signature + IHDR) of the given size. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0)
  new DataView(b.buffer).setUint32(16, width)
  new DataView(b.buffer).setUint32(20, height)
  return b
}

/** SOI + APP0 + a frame header (SOF0 or SOF2) of the given size. */
function jpeg(width: number, height: number, sof = 0xc0): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]
  const sofSeg = [0xff, sof, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  return Uint8Array.from([0xff, 0xd8, ...app0, ...sofSeg, 0xff, 0xd9])
}

function webpVp8x(width: number, height: number): Uint8Array {
  const b = new Uint8Array(30)
  b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0)
  b.set([...'WEBPVP8X'].map((c) => c.charCodeAt(0)), 8)
  const w = width - 1, h = height - 1
  b.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 24)
  return b
}

describe('imageSize (server/media/dimensions.ts)', () => {
  it('reads PNG, baseline and progressive JPEG, and WebP (VP8X) headers', () => {
    expect(imageSize(PNG_1X1, 'image/png')).toEqual({ width: 1, height: 1 })
    expect(imageSize(png(3840, 2160), 'image/png')).toEqual({ width: 3840, height: 2160 })
    expect(imageSize(jpeg(800, 600), 'image/jpeg')).toEqual({ width: 800, height: 600 })
    expect(imageSize(jpeg(3840, 2160, 0xc2), 'image/jpeg')).toEqual({ width: 3840, height: 2160 })
    expect(imageSize(webpVp8x(1200, 900), 'image/webp')).toEqual({ width: 1200, height: 900 })
  })
  it('null when the header does not tell', () => {
    expect(imageSize(JPEG_STUB, 'image/jpeg')).toBeNull()
    expect(imageSize(new Uint8Array(8), 'image/png')).toBeNull()
    expect(imageSize(png(10, 10), 'video/mp4')).toBeNull()
  })
})
