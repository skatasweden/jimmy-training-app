import { describe, it, expect, vi, afterEach } from 'vitest'
import { compressImage } from './image-compress'

/** jsdom has no image decoder or canvas encoder: stub both so the size logic can be checked. */
function stubBrowser(width: number, height: number) {
  const close = vi.fn()
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height, close })))
  const drawn: Array<[number, number]> = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = this
    return { drawImage: () => { drawn.push([canvas.width, canvas.height]) } } as unknown as CanvasRenderingContext2D
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback) {
    cb(new Blob([new Uint8Array(50 * 1024)], { type: 'image/jpeg' }))
  })
  return { drawn, close }
}
const jpeg = (bytes: number) => new File([new Uint8Array(bytes)], 'a.jpg', { type: 'image/jpeg' })

describe('compressImage', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('a small JPEG that is larger than the max edge is still downscaled (a 4K photo at 277 KB)', async () => {
    const { drawn } = stubBrowser(3840, 2160)
    const file = jpeg(277 * 1024)
    const out = await compressImage(file, 800)
    expect(out).not.toBe(file)
    expect(drawn).toEqual([[800, 450]])
  })

  it('a small JPEG that already fits is kept as is', async () => {
    const { drawn, close } = stubBrowser(640, 480)
    const file = jpeg(100 * 1024)
    expect(await compressImage(file, 800)).toBe(file)
    expect(drawn).toEqual([])
    expect(close).toHaveBeenCalled()
  })
})
