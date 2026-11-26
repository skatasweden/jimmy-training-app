/**
 * Client-side image compression before upload (docs/RUNTIME-PARITY.md escalation rule 1: media
 * work happens in the browser, never in the Worker). Downscales to ≤ `maxEdge` px and re-encodes
 * as JPEG. Falls back to the ORIGINAL file when the browser cannot decode/encode (jsdom, exotic
 * formats) — the server's magic-byte check + size cap still decide.
 */
export const IMAGE_MAX_EDGE = 1600
export const IMAGE_JPEG_QUALITY = 0.82
/** A JPEG below this size that already fits within `maxEdge` is kept as is (already small). */
const SKIP_BELOW_BYTES = 300 * 1024

export async function compressImage(file: File, maxEdge = IMAGE_MAX_EDGE): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return file
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return file
  }
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  // The size shortcut only applies when the pixels already fit: a small but huge-pixel JPEG
  // (a 4K photo at 277 KB) must still be downscaled.
  if (scale === 1 && file.size <= SKIP_BELOW_BYTES && file.type === 'image/jpeg') {
    bitmap.close()
    return file
  }
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    return file
  }
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', IMAGE_JPEG_QUALITY))
  if (!blob) return file
  // Never "compress" into something bigger.
  return blob.size < file.size || scale < 1 ? blob : file
}
