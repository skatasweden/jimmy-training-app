/** Tiny valid media fixtures for upload tests — real magic bytes, no real content. */

/** 1×1 transparent PNG (68 bytes). */
export const PNG_1X1 = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
)

/** Minimal JPEG start-of-image + APP0 header + end-of-image (enough for the sniff, not decodable). */
export const JPEG_STUB = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
])

function isoBmff(brand: string): Uint8Array {
  const compat = 'isomiso2mp41'
  const body = `ftyp${brand}` + String.fromCharCode(0, 0, 0, 0) + compat
  const size = 4 + body.length
  const out = new Uint8Array(size + 8)
  out[3] = size
  for (let i = 0; i < body.length; i++) out[4 + i] = body.charCodeAt(i)
  return out
}
/** ftyp box with brand isom → sniffed as video/mp4. */
export const MP4_STUB = isoBmff('isom')
/** ftyp box with brand qt   → sniffed as video/quicktime. */
export const MOV_STUB = isoBmff('qt  ')
/** ftyp box with brand heic → NOT accepted (an image container the browser cannot show everywhere). */
export const HEIC_STUB = isoBmff('heic')

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0))
/** EBML header + "webm" doctype. */
export const WEBM_STUB = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0x82, 0x84, ...ascii('webm'), 0x42, 0x87, 0x81, 0x02])
/** EBML header + "matroska" doctype → NOT accepted. */
export const MKV_STUB = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0x82, 0x88, ...ascii('matroska'), 0x42, 0x87, 0x81, 0x02])

/** `<svg …` — text a client could label image/svg+xml; must be refused. */
export const SVG_TEXT = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
export const GIF_STUB = new TextEncoder().encode('GIF89a     ;')
