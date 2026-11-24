/**
 * The body of a route that also accepts NO body (log a set as prescribed, complete a session with
 * nothing to add). An empty body (or only white space, or JSON `null`) is `{}`; anything else must
 * parse as JSON. A broken or cut-off body is NOT "no body" — reading it as one would record
 * something else than what was sent (the set as prescribed, a session completed without its note),
 * so the route refuses it with `invalid_body`.
 */
import type { Context } from 'hono'

export type OptionalBody = { ok: true; body: unknown } | { ok: false }

export async function readOptionalJsonBody(c: Context): Promise<OptionalBody> {
  const text = await c.req.text().catch(() => null)
  if (text === null) return { ok: false }
  if (text.trim() === '') return { ok: true, body: {} }
  try {
    return { ok: true, body: (JSON.parse(text) as unknown) ?? {} }
  } catch {
    return { ok: false }
  }
}
