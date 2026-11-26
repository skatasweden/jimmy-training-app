/**
 * The pixel size of a JPEG / PNG / WebP, read from its header bytes only (no decoding — the Worker
 * has no image library). null when the header does not say (a truncated or odd file); callers decide
 * what that means. Used to keep oversized pictures out where a small one is all that is ever shown
 * (the profile picture: a 40 px circle on every feed card).
 */
export interface ImageSize {
  width: number
  height: number
}

function u16be(b: Uint8Array, i: number): number {
  return (b[i]! << 8) | b[i + 1]!
}
function u32be(b: Uint8Array, i: number): number {
  return ((b[i]! << 24) >>> 0) + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!)
}
function u16le(b: Uint8Array, i: number): number {
  return b[i]! | (b[i + 1]! << 8)
}
function u24le(b: Uint8Array, i: number): number {
  return b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)
}

function jpegSize(b: Uint8Array): ImageSize | null {
  let i = 2
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1]!
    if (marker === 0xff) { i += 1; continue } // fill byte
    // Markers without a length: TEM, RSTn, SOI, EOI.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { i += 2; continue }
    if (i + 3 >= b.length) return null
    const len = u16be(b, i + 2)
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC): precision(1) height(2) width(2).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 8 >= b.length) return null
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) }
    }
    if (marker === 0xda) return null // start of scan before any frame header
    i += 2 + len
  }
  return null
}

function webpSize(b: Uint8Array): ImageSize | null {
  if (b.length < 30) return null
  const chunk = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!)
  // Lossy: the frame tag (3) and the start code (3) at 20, then 14-bit width and height.
  if (chunk === 'VP8 ') return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  if (chunk === 'VP8L') {
    const b0 = b[21]!, b1 = b[22]!, b2 = b[23]!, b3 = b[24]!
    return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) }
  }
  if (chunk === 'VP8X') return { width: 1 + u24le(b, 24), height: 1 + u24le(b, 27) }
  return null
}

/** The width and height in pixels, or null when the header does not tell. */
export function imageSize(bytes: Uint8Array, mime: string): ImageSize | null {
  if (mime === 'image/png') return bytes.length >= 24 ? { width: u32be(bytes, 16), height: u32be(bytes, 20) } : null
  if (mime === 'image/jpeg') return jpegSize(bytes)
  if (mime === 'image/webp') return webpSize(bytes)
  return null
}
