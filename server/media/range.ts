/**
 * Byte ranges for the product films under `/video/*` (the "how to connect" film, 2026-12-17).
 *
 * Workers Static Assets answer a `Range` request with the whole file and status 200 (measured on
 * staging and prod, 2026-12-17), and Safari on iPhone will not play a video from a server that
 * does not answer `Range: bytes=0-1` with 206. So `/video/*` reaches the Worker first
 * (`run_worker_first` in wrangler.toml), which reads the file through the `ASSETS` binding and
 * cuts the asked-for bytes out of it here. The films are a few MB, so reading one whole is cheap.
 */

/** One range asked for, resolved against the file's size; `null` = cannot be satisfied. */
export function parseRange(header: string, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '') || size === 0) return null
  let start: number
  let end: number
  if (m[1] === '') {
    // bytes=-N: the last N bytes
    const n = Number(m[2])
    if (n === 0) return null
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  if (start >= size || start > end) return null
  return { start, end }
}

/**
 * The answer to `request` from the whole file in `full`: 206 with the bytes asked for, 416 for a
 * range outside the file, the file as it is when no single range was asked for. Always says
 * `Accept-Ranges: bytes`. A multi-range request (`bytes=0-1,5-9`) gets the whole file (allowed).
 */
export async function rangeResponse(request: Request, full: Response): Promise<Response> {
  if (!full.ok) return full
  const headers = new Headers(full.headers)
  headers.set('Accept-Ranges', 'bytes')
  headers.set('Cache-Control', 'public, max-age=86400')
  const asked = request.headers.get('Range')
  if (!asked || asked.includes(',')) return new Response(full.body, { status: 200, headers })

  const body = await full.arrayBuffer()
  const size = body.byteLength
  const range = parseRange(asked, size)
  if (!range) {
    headers.delete('Content-Length')
    headers.set('Content-Range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
  headers.set('Content-Length', String(range.end - range.start + 1))
  return new Response(body.slice(range.start, range.end + 1), { status: 206, headers })
}
