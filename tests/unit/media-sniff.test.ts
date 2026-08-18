import { describe, it, expect } from 'vitest'
import { isMediaKind, MEDIA_LIMITS, mediaObjectPath, sniffMediaType } from '../../server/exercise/media'
import { GIF_STUB, HEIC_STUB, JPEG_STUB, MKV_STUB, MOV_STUB, MP4_STUB, PNG_1X1, SVG_TEXT, WEBM_STUB } from '../helpers/media'

/** server/exercise/media.ts — the G8 upload engine's type sniff (bytes decide, never the client MIME). */
describe('media sniff', () => {
  it('accepts exactly the whitelisted image/video containers', () => {
    expect(sniffMediaType(PNG_1X1)).toEqual({ kind: 'image', mime: 'image/png', ext: 'png' })
    expect(sniffMediaType(JPEG_STUB)).toEqual({ kind: 'image', mime: 'image/jpeg', ext: 'jpg' })
    const webp = new Uint8Array(16)
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0)
    expect(sniffMediaType(webp)).toEqual({ kind: 'image', mime: 'image/webp', ext: 'webp' })
    expect(sniffMediaType(MP4_STUB)).toEqual({ kind: 'video', mime: 'video/mp4', ext: 'mp4' })
    expect(sniffMediaType(MOV_STUB)).toEqual({ kind: 'video', mime: 'video/quicktime', ext: 'mov' })
    expect(sniffMediaType(WEBM_STUB)).toEqual({ kind: 'video', mime: 'video/webm', ext: 'webm' })
  })

  it('refuses everything else — svg/html text, gif, heic (ftyp but not video), mkv, too-short, empty', () => {
    expect(sniffMediaType(SVG_TEXT)).toBeNull()
    expect(sniffMediaType(GIF_STUB)).toBeNull()
    expect(sniffMediaType(HEIC_STUB)).toBeNull()
    expect(sniffMediaType(MKV_STUB)).toBeNull()
    expect(sniffMediaType(new TextEncoder().encode('<!doctype html><html></html>'))).toBeNull()
    expect(sniffMediaType(new TextEncoder().encode('%PDF-1.7 ....'))).toBeNull()
    expect(sniffMediaType(new Uint8Array([0xff, 0xd8]))).toBeNull()
    expect(sniffMediaType(new Uint8Array(0))).toBeNull()
  })

  it('kinds, limits and org-scoped object paths', () => {
    expect(isMediaKind('image')).toBe(true)
    expect(isMediaKind('video')).toBe(true)
    expect(isMediaKind('gif')).toBe(false)
    expect(isMediaKind(undefined)).toBe(false)
    expect(MEDIA_LIMITS.image).toBe(8 * 1024 * 1024)
    expect(MEDIA_LIMITS.video).toBe(50 * 1024 * 1024)
    const p = mediaObjectPath('org-1', 'ex-1', 'image', 'jpg')
    expect(p).toMatch(/^orgs\/org-1\/exercises\/ex-1\/image-[0-9a-f-]{36}\.jpg$/)
    expect(mediaObjectPath('org-1', 'ex-1', 'image', 'jpg')).not.toBe(p)
  })
})
